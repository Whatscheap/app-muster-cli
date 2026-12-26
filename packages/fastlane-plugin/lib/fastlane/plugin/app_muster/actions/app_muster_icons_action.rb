require 'fastlane/action'
require 'fastlane_core/configuration/config_item'
require_relative '../helper/android_icons'
require_relative '../helper/connection'
require_relative '../helper/ios_icons'
require_relative '../helper/project_changes'

module Fastlane
  module Actions
    module SharedValues
      APP_MUSTER_ICON_FILES = :APP_MUSTER_ICON_FILES
    end

    # app_muster_icons: puts the icons made in App Muster into the app's project, before a lane builds it: the
    # single-size icon with its dark and tinted looks (helper/ios_icons.rb), or the adaptive icon and what older phones
    # show (helper/android_icons.rb). Nothing is written until every file is there.
    class AppMusterIconsAction < Action
      PLATFORM_NAME = :PLATFORM_NAME
      # Where App Muster's files may go: one folder, and a plain name in it.
      PATH = %r{\A[A-Za-z0-9-]+(\.appiconset)?/[A-Za-z0-9_@.-]+\.(png|xml|json)\z}

      def self.run(params)
        platform = platform_of(params)
        app = AppMuster::Connection.app_identifier(params, platform, 'icons')
        client = AppMuster::Connection.client(params)
        badge = params[:badge].to_s.strip
        icons = answer_of(client.icons(app, platform: platform, badge: badge.empty? ? nil : badge), app)
        check_paths(icons)

        project = icons['app']['platform'] == 'android' ? AppMuster::AndroidIcons : AppMuster::IosIcons
        folder = folder_of(params, icons['app']['platform'])
        pictures = download(client, icons['images'], app)
        changes = AppMuster::ProjectChanges.new
        project.write(folder, icons, pictures, changes)
        report(icons, folder, changes)
        project.warnings(folder).each { |warning| UI.important(warning) }
        lane_context[SharedValues::APP_MUSTER_ICON_FILES] = changes.paths
      end

      # The option's, else the platform block's; without either App Muster knows it by the app.
      def self.platform_of(params)
        named = params[:platform] || lane_context[PLATFORM_NAME]
        %w[ios android].include?(named.to_s) ? named.to_s : nil
      end

      def self.folder_of(params, platform)
        project = params[:project_path].chomp('/')
        return AppMuster::IosIcons.find(project) unless platform == 'android'

        AppMuster::AndroidIcons.find(params[:res_path]&.chomp('/'), project)
      end

      def self.answer_of(result, app)
        UI.user_error!(AppMuster::Connection.failure_line(app, result.error.code, result.error.message)) if result.error
        result.data
      end

      def self.check_paths(icons)
        wrong = (icons['images'] + icons['files']).map { |file| file['path'] }.grep_v(PATH)
        UI.user_error!("App Muster answered files this version of the plugin doesn't know: #{wrong.join(', ')}. Update fastlane-plugin-app_muster.") unless wrong.empty?
      end

      # The bytes of each image by its path; one that goes to two places comes once.
      def self.download(client, images, app)
        bytes = images.map { |image| image['download'] }.uniq.to_h { |path| [path, answer_of(client.icon(path), app)] }
        images.to_h { |image| [image['path'], bytes[image['download']]] }
      end

      def self.report(icons, folder, changes)
        name = icons['app']['name']
        if changes.paths.empty?
          UI.success("#{name}  #{folder} has these icons already")
        else
          UI.success("#{name}  icons put into #{folder}")
          changes.written.each { |path| UI.message("  wrote #{path}") }
          changes.removed.each { |path| UI.message("  removed #{path}") }
        end
        UI.important("The icons say “#{icons['badge']}”: build only test versions with them. Run app_muster_icons without badge before a store build.") if icons['badge']
      end

      def self.description
        'Puts the app\'s icons made in App Muster into its Xcode or Android project, before the build'
      end

      def self.details
        'iOS: the single-size icon with its dark and tinted looks, into AppIcon.appiconset. Android: the adaptive icon, its themed one, and the pictures older phones show, under the names the manifest has. Files that are the same already are left alone, and so is everything else in the project. With badge, a short text stands on the icons of a test build.'
      end

      def self.authors
        ['App Muster']
      end

      def self.available_options
        [
          FastlaneCore::ConfigItem.new(key: :app_identifier, optional: true,
                                       description: 'The bundle ID or package name of the app whose icons to put in. Default: the Appfile\'s'),
          FastlaneCore::ConfigItem.new(key: :platform, optional: true, skip_type_validation: true,
                                       description: 'ios or android. Default: the platform block\'s; needed only when both apps have the same ID',
                                       verify_block: proc { |value| UI.user_error!('platform is ios or android.') unless %w[ios android].include?(value.to_s) }),
          FastlaneCore::ConfigItem.new(key: :project_path, env_name: 'APP_MUSTER_PROJECT_PATH', default_value: '.',
                                       description: 'The project\'s folder, or for iOS the asset catalog or icon set itself (Assets.xcassets, AppIcon.appiconset)'),
          FastlaneCore::ConfigItem.new(key: :res_path, env_name: 'APP_MUSTER_RES_PATH', optional: true,
                                       description: 'Android: the res folder the icons go into, such as app/src/harbor/res for a flavour. Default: the app\'s main one'),
          FastlaneCore::ConfigItem.new(key: :badge, env_name: 'APP_MUSTER_ICON_BADGE', optional: true,
                                       description: 'For test builds only: a text of up to 12 characters drawn on the icons, such as Beta or a version'),
          *AppMuster::Connection.options
        ]
      end

      def self.output
        [['APP_MUSTER_ICON_FILES', 'The files the action wrote or removed']]
      end

      def self.return_value
        'The paths of the files it wrote or removed; empty when the project had these icons already'
      end

      def self.example_code
        [
          'app_muster_icons # before gym or gradle',
          'app_muster_icons(app_identifier: "com.example.harbor", project_path: "ios/Runner/Assets.xcassets")',
          'app_muster_icons(app_identifier: "com.example.harbor", platform: "android", res_path: "app/src/harbor/res")',
          'app_muster_icons(badge: "Beta") # for a test build'
        ]
      end

      def self.category
        :building
      end

      def self.is_supported?(platform)
        [:ios, :android, nil].include?(platform)
      end
    end
  end
end
