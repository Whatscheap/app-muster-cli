require 'fastlane/action'
require 'fastlane/boolean'
require 'fastlane_core/configuration/config_item'
require_relative '../helper/connection'
require_relative '../helper/screenshots'
require_relative '../helper/uploader'

module Fastlane
  module Actions
    module SharedValues
      APP_MUSTER_BUILD_IDS = :APP_MUSTER_BUILD_IDS
      APP_MUSTER_BUILD_URLS = :APP_MUSTER_BUILD_URLS
      APP_MUSTER_SCREENSHOTS_URL = :APP_MUSTER_SCREENSHOTS_URL
    end

    # app_muster_upload: hands the builds a lane made to App Muster, into each app's pool, where a release takes them.
    # Every AAB flavour one Gradle call built goes in one step. With screenshots, a folder of store screenshots goes to
    # the brand's Prepare for review › Images, or a live app's store listing, instead (helper/screenshots.rb). Only
    # fastlane's options, lane_context and UI are used; the HTTP calls are the plugin's own (helper/client.rb).
    class AppMusterUploadAction < Action
      # Outcomes that stop the files still to go.
      STOPPING = [:auth, :unreachable].freeze
      # lane_context keys set by gym (build_app), gradle and fastlane's runner: their SharedValues, by value.
      IPA_OUTPUT_PATH = :IPA_OUTPUT_PATH
      GRADLE_ALL_AAB_OUTPUT_PATHS = :GRADLE_ALL_AAB_OUTPUT_PATHS
      GRADLE_AAB_OUTPUT_PATH = :GRADLE_AAB_OUTPUT_PATH
      PLATFORM_NAME = :PLATFORM_NAME

      def self.run(params)
        return upload_screenshots(params) if params[:screenshots]

        files = files_of(params)
        check_files(files, params)
        uploader = AppMuster::Uploader.new(AppMuster::Connection.client(params), wait: params[:wait], on_put_retry: ->(error, wait) { AppMuster::Connection.retrying('upload', error, wait) }, on_parts: ->(text) { UI.message(text) })
        results = upload_all(uploader, files, identity_of(params))

        accepted = results.select { |result| result.outcome == :accepted }
        lane_context[SharedValues::APP_MUSTER_BUILD_IDS] = accepted.map { |result| result.build['id'] }
        lane_context[SharedValues::APP_MUSTER_BUILD_URLS] = accepted.map { |result| result.build['url'] }
        failed = results - accepted
        UI.user_error!(failed.map { |result| AppMuster::Connection.failure_line(File.basename(result.file), result.error.code, result.error.message) }.join("\n")) unless failed.empty?
        accepted.map(&:build)
      end

      # A screenshot folder, for the app app_identifier (else the Appfile) names, on the platform block's platform.
      def self.upload_screenshots(params)
        folder = params[:screenshots].to_s
        platform = lane_context[PLATFORM_NAME]
        check_screenshots(folder, params)
        bundle_id = AppMuster::Connection.app_identifier(params, platform, 'screenshots')
        screenshots = AppMuster::Screenshots.new(AppMuster::Connection.client(params), on_put_retry: ->(path, error, wait) { AppMuster::Connection.retrying("upload #{path}", error, wait) })
        result = screenshots.upload(folder, bundle_id: bundle_id, platform: [:ios, :android].include?(platform) ? platform.to_s : nil)
        UI.user_error!(AppMuster::Connection.failure_line(File.basename(folder), result.error.code, result.error.message)) unless result.outcome == :accepted

        report_screenshots(folder, result.set)
        lane_context[SharedValues::APP_MUSTER_SCREENSHOTS_URL] = result.set['url']
        result.set
      end

      # Before any call: the folder there.
      def self.check_screenshots(folder, params)
        UI.user_error!("#{folder} isn't a folder. Check the path, and that the screenshots are taken earlier in the lane.") unless File.directory?(folder)
        UI.user_error!('wait is for builds: a screenshot folder is checked as it is uploaded.') unless params[:wait]
      end

      # The brand or app and its language, how many each size took and the link; then as what they were taken, the other
      # languages, and what was left out.
      def self.report_screenshots(folder, set)
        counts = set['counts'].map { |size, count| "#{size} #{count}" }.join('  ')
        UI.success("#{File.basename(folder)}  #{set['brand']} #{set['locale']}  #{counts}  #{set['url'] || set['id']}")
        tell_taken_as(set['captures'], set['finished']) if set['captures']
        tell_tally('Other languages', set['files'].filter_map { |file| file['locale'] if file['size'] })
        tell_tally('Left out', set['files'].filter_map { |file| file['skipped'] })
      end

      # A finished picture is known by its name alone: one without it gets a frame around it, so the name is said beside
      # any capture.
      def self.tell_taken_as(captures, finished)
        hint = ". End a finished picture's file name in _framed to have it used as it is" if captures.positive?
        UI.message("Taken as: #{captures} #{captures == 1 ? 'capture' : 'captures'}, #{finished} finished#{hint}")
      end

      # "Left out: 2 other-language, 1 framed"; nothing when there is none.
      def self.tell_tally(what, values)
        UI.message("#{what}: #{values.tally.map { |value, count| "#{count} #{value}" }.join(', ')}") unless values.empty?
      end

      # What the lane says the files are, declared with each so a build that can never ship is refused before it goes.
      def self.identity_of(params)
        { bundleId: params[:app_identifier], version: params[:version]&.to_s, build: params[:build_number]&.to_s }
      end

      # One after another; a token or server failure stops the rest (the same token and server serve them).
      def self.upload_all(uploader, files, identity)
        results = []
        files.each_with_index do |file, index|
          UI.message("Uploading #{File.basename(file)} (#{format('%.1f', File.size(file) / 1_048_576.0)} MB)")
          result = uploader.upload(file, identity)
          results << result
          report(result)
          next unless STOPPING.include?(result.outcome) && index < files.length - 1

          UI.error("Not uploaded: #{files[(index + 1)..].map { |rest| File.basename(rest) }.join(', ')}")
          break
        end
        results
      end

      # The files to upload: those named, else what this lane built: in a `platform :ios` block the IPA gym made, in
      # `platform :android` every AAB the last gradle call made; outside a platform block the AABs, else the IPA.
      def self.files_of(params)
        return Array(params[:files]) unless params[:files].nil? || params[:files].empty?
        return [params[:file]] if params[:file]

        aabs = Array(lane_context[GRADLE_ALL_AAB_OUTPUT_PATHS]).compact
        aabs = [lane_context[GRADLE_AAB_OUTPUT_PATH]].compact if aabs.empty?
        ipa = [lane_context[IPA_OUTPUT_PATH]].compact
        case lane_context[PLATFORM_NAME]
        when :ios then ipa
        when :android then aabs
        else aabs.empty? ? ipa : aabs
        end
      end

      # Before any call: every file there and an IPA or AAB; the bundle ID only for one file.
      def self.check_files(files, params)
        UI.user_error!('No build to upload: pass file or files, or build one with gym or gradle earlier in the lane.') if files.empty?
        files.each do |file|
          UI.user_error!("#{file} isn't there.") unless File.file?(file)
          UI.user_error!("#{File.basename(file)} isn't an .ipa or .aab.") unless AppMuster::Uploader.platform_of(file)
        end
        return unless params[:app_identifier] && files.length > 1

        UI.user_error!("app_identifier describes one file and #{files.length} are being uploaded: leave it out, App Muster reads each file's.")
      end

      def self.report(result)
        name = File.basename(result.file)
        if result.outcome == :accepted
          build = result.build
          identity = build['identity'] ? "  #{build['identity']['bundleId']} #{build['identity']['version']} (#{build['identity']['build']})" : ''
          UI.success("#{name}  #{build['state']}#{identity}  #{build['url'] || build['id']}")
          # The app's release waits for another version than this build's: nothing failed, so the lane goes on.
          waiting = build.dig('waitingRelease', 'version')
          UI.important("Release #{waiting} needs a #{waiting} build.") if waiting
        else
          UI.error(AppMuster::Connection.failure_line(name, result.error.code, result.error.message))
        end
      end

      def self.description
        'Hands IPAs and AABs to App Muster, every flavour one Gradle call built in one step, and store screenshots'
      end

      def self.details
        'Each file goes into its app\'s pool in App Muster, where a release takes it to the stores. A screenshots folder (Maestro, or fastlane snapshot and screengrab) goes to the brand\'s Prepare for review › Images, or to a live app\'s store listing. The lane fails when App Muster refuses a build or a folder, naming the code and the fix.'
      end

      def self.authors
        ['App Muster']
      end

      def self.available_options
        [
          FastlaneCore::ConfigItem.new(key: :file, env_name: 'APP_MUSTER_FILE', optional: true, conflicting_options: [:files],
                                       description: 'The .ipa or .aab to upload. Default: what gym or gradle built in this lane'),
          FastlaneCore::ConfigItem.new(key: :files, env_name: 'APP_MUSTER_FILES', type: Array, optional: true, conflicting_options: [:file],
                                       description: 'Several .ipa and .aab files, uploaded one after another'),
          FastlaneCore::ConfigItem.new(key: :screenshots, env_name: 'APP_MUSTER_SCREENSHOTS', optional: true, conflicting_options: [:file, :files],
                                       description: 'A folder of store screenshots Maestro or fastlane wrote, for the brand\'s Images or a live app\'s store listing, instead of builds'),
          FastlaneCore::ConfigItem.new(key: :app_identifier, optional: true,
                                       description: 'The bundle ID or package name the file must have (one file only), or the app the screenshots are for'),
          FastlaneCore::ConfigItem.new(key: :version, optional: true, skip_type_validation: true,
                                       description: 'The version every file must have'),
          FastlaneCore::ConfigItem.new(key: :build_number, optional: true, skip_type_validation: true,
                                       description: 'The build number (CFBundleVersion or versionCode) every file must have'),
          FastlaneCore::ConfigItem.new(key: :wait, type: Boolean, default_value: true,
                                       description: 'Wait for App Muster to check each file; false: upload and go on'),
          *AppMuster::Connection.options
        ]
      end

      def self.output
        [
          ['APP_MUSTER_BUILD_IDS', 'The ids of the builds App Muster took, in file order'],
          ['APP_MUSTER_BUILD_URLS', 'Where to see each of them in App Muster'],
          ['APP_MUSTER_SCREENSHOTS_URL', 'Where to see the screenshots in App Muster']
        ]
      end

      def self.return_value
        'The builds App Muster took: one hash per file (id, state, platform, size, identity, url, waitingRelease); with screenshots, the set (counts per size, captures, finished, locale, url)'
      end

      def self.example_code
        [
          'app_muster_upload # after gym, or after gradle(task: "bundle") built every flavour',
          'app_muster_upload(files: ["app/build/outputs/bundle/harborRelease/app-harbor-release.aab", "build/Harbor.ipa"])',
          'app_muster_upload(file: "build/Harbor.ipa", app_identifier: "com.example.harbor", build_number: "290")',
          'app_muster_upload(screenshots: "fastlane/screenshots", app_identifier: "com.example.harbor") # after Maestro or snapshot'
        ]
      end

      def self.category
        :production
      end

      def self.is_supported?(platform)
        [:ios, :android, nil].include?(platform)
      end
    end
  end
end
