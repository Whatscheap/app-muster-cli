require 'rexml/document'
require_relative 'errors'

module Fastlane
  module AppMuster
    # An app's icons in an Android project: what App Muster answers from the `res` folder on, under the names the
    # project's manifest has for its launcher icons. App Muster's own layers (`brand_icon_…`) stand beside them.
    module AndroidIcons
      # Where an app's resources are, from the folders a lane may run in.
      USUAL = %w[app/src/main/res android/app/src/main/res src/main/res].freeze
      ANDROID = 'http://schemas.android.com/apk/res/android'.freeze
      RESOURCE = %r{\A@(mipmap|drawable)/([a-z0-9_]+)\z}
      LAYERS = 'mipmap*/brand_icon_*.*'.freeze

      # A launcher icon as the manifest names it.
      Resource = Struct.new(:type, :name)
      DEFAULT_ICON = Resource.new('mipmap', 'ic_launcher').freeze
      DEFAULT_ROUND = Resource.new('mipmap', 'ic_launcher_round').freeze

      # The `res` folder to write to: the one given (a flavour's need not be there yet), or the app's in the project's.
      def self.find(res, project)
        unless res.nil?
          UI.user_error!("#{res} isn't there, nor the source set it would be in: res_path is a folder such as app/src/main/res.") unless File.directory?(res) || File.directory?(File.dirname(res))
          return res
        end
        USUAL.map { |path| project == '.' ? path : File.join(project, path) }.find { |path| File.directory?(path) } ||
          UI.user_error!("#{project} has no #{USUAL.first}. Give res_path the folder the icons go into, such as app/src/harbor/res for a flavour.")
      end

      # What the manifest calls the launcher icons: { icon:, round: (nil when it has none), read: false when it doesn't
      # say }.
      def self.names(res)
        named_icon, named_round = named(res)
        return { icon: DEFAULT_ICON, round: DEFAULT_ROUND, read: false } if named_icon.nil?

        icon = resource(named_icon)
        round = named_round && (resource(named_round) || DEFAULT_ROUND)
        { icon: icon || DEFAULT_ICON, round: round == icon ? nil : round, read: !icon.nil? }
      end

      # The icon and the round icon as the manifests write them. A flavour's manifest goes before the main one's, which it
      # is merged into an attribute at a time.
      def self.named(res)
        manifests = [File.expand_path('../AndroidManifest.xml', res), File.expand_path('../../main/AndroidManifest.xml', res)].uniq
        applications = manifests.filter_map { |path| application_of(path) }
        %i[icon round].map { |name| applications.filter_map { |application| application[name] }.first }
      end

      def self.application_of(path)
        return nil unless File.file?(path)

        application = REXML::XPath.first(REXML::Document.new(File.read(path, encoding: 'bom|utf-8')), '/manifest/application')
        application && { icon: attribute(application, 'icon'), round: attribute(application, 'roundIcon') }
      rescue REXML::ParseException
        nil
      end

      def self.attribute(element, name)
        element.attributes.get_attribute_ns(ANDROID, name)&.value
      end

      def self.resource(value)
        found = RESOURCE.match(value)
        found && Resource.new(found[1], found[2])
      end

      # `icons`: the list App Muster answered; `pictures`: the bytes of its images by their path.
      def self.write(res, icons, pictures, changes)
        files = pictures.merge(icons['files'].to_h { |file| [file['path'], file['text']] })
        launchers = names(res)
        icon, others = files.partition { |path, _bytes| of?(path, DEFAULT_ICON) }.map(&:to_h)
        round, layers = others.partition { |path, _bytes| of?(path, DEFAULT_ROUND) }.map(&:to_h)
        write_layers(res, layers, changes)
        write_launcher(res, launchers[:icon], icon, changes)
        write_launcher(res, launchers[:round], round, changes) if launchers[:round]
      end

      def self.of?(path, resource)
        File.basename(path, '.*') == resource.name
      end

      # The layers there are, and none that an icon made before had.
      def self.write_layers(res, layers, changes)
        written = layers.map { |path, bytes| File.join(res, path).tap { |file| changes.write(file, bytes) } }
        (files_in(res, LAYERS) - written).each { |path| changes.remove(path) }
      end

      # One launcher icon in each configuration it is needed in. The project's own in other densities and versions goes;
      # without a picture for the phones before Android 8, theirs stays what it was.
      def self.write_launcher(res, launcher, files, changes)
        by_folder = files.to_h { |path, bytes| [File.dirname(path).sub('mipmap', launcher.type), [File.extname(path), bytes]] }
        needed = by_folder.merge(over_main(res, launcher, by_folder))
        written = needed.map { |folder, (extension, bytes)| File.join(res, folder, "#{launcher.name}#{extension}").tap { |path| changes.write(path, bytes) } }
        pictures = by_folder.keys.any? { |folder| !adaptive?(folder) }
        stale = variants(res, launcher).select { |path| pictures || adaptive?(path) }
        (stale - written).each { |path| changes.remove(path) }
      end

      # What a flavour needs besides: a phone would take the main source set's icon in each density and version the
      # flavour has none for, so these get the same files.
      def self.over_main(res, launcher, by_folder)
        main = File.expand_path('../../main/res', res)
        return {} if main == File.expand_path(res)

        folders = variants(main, launcher).map { |path| File.basename(File.dirname(path)) }.uniq - by_folder.keys
        folders.to_h { |folder| [folder, by_folder.find { |ours, _file| adaptive?(ours) == adaptive?(folder) }&.last] }.compact
      end

      def self.adaptive?(path)
        path.include?('-anydpi')
      end

      # Every file of a launcher icon in a `res` folder.
      def self.variants(res, launcher)
        files_in(res, "#{launcher.type}{,-*}/#{launcher.name}.*")
      end

      def self.files_in(res, pattern)
        Dir.glob(pattern, base: res).sort.map { |path| File.join(res, path) }
      end

      def self.warnings(res)
        names(res)[:read] ? [] : ["The manifest doesn't say plainly which launcher icon the app has, so the icons are called #{DEFAULT_ICON.name} and #{DEFAULT_ROUND.name}. The app has them when its manifest has android:icon=\"@mipmap/#{DEFAULT_ICON.name}\"."]
      end
    end
  end
end
