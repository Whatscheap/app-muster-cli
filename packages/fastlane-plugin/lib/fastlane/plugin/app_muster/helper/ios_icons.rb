require 'json'
require_relative 'errors'

module Fastlane
  module AppMuster
    # An app's icons in an Xcode project: the pictures and the Contents.json of its icon set, which App Muster answers as
    # `AppIcon.appiconset/…`. Everything else in the asset catalog, and what the set has for a Mac or a watch, stays.
    module IosIcons
      SET = 'AppIcon.appiconset'.freeze
      # Folders that have other projects' icon sets, or copies of this one's.
      SKIPPED = %w[node_modules Pods Carthage SourcePackages DerivedData build vendor].freeze

      # The icon set `path` names: the set itself, the one of an asset catalog (made when it has none), or the one there
      # is in a project's folder.
      def self.find(path)
        return path if path.end_with?('.appiconset') && File.directory?(File.dirname(path))

        UI.user_error!("#{path} isn't there: project_path is the project's folder, or its asset catalog (Assets.xcassets).") unless File.directory?(path)
        sets = sets_in(path)
        return sets.first if sets.length == 1
        return File.join(path, SET) if sets.empty? && path.end_with?('.xcassets')

        which = sets.empty? ? "no #{SET}. Give project_path the asset catalog the icon goes into, such as ios/Runner/Assets.xcassets." : "several app icons. Give project_path the one to change:\n  #{sets.join("\n  ")}"
        UI.user_error!("#{path} has #{which}")
      end

      # The icon sets of a folder that are an iOS app's: a Flutter project has one more for its Mac app.
      def self.sets_in(folder)
        found = Dir.glob("**/#{SET}", base: folder).reject { |path| path.split('/').intersect?(SKIPPED) }
        found.map { |path| folder == '.' ? path : File.join(folder, path) }.sort.select do |set|
          entries = contents_of(set)['images'] || []
          entries.empty? || entries.any? { |entry| ios?(entry) }
        end
      end

      def self.contents_of(set)
        file = File.join(set, 'Contents.json')
        return {} unless File.file?(file)

        contents = JSON.parse(File.read(file, encoding: 'bom|utf-8'))
        contents.kind_of?(Hash) ? contents : {}
      rescue JSON::ParserError
        UI.user_error!("#{file} isn't JSON. Delete it, then run the lane again.")
      end

      def self.ios?(entry)
        return [nil, 'ios'].include?(entry['platform']) if entry['idiom'] == 'universal'

        %w[iphone ipad ios-marketing car].include?(entry['idiom'])
      end

      # `icons`: the list App Muster answered; `pictures`: the bytes of its images by their path.
      def self.write(set, icons, pictures, changes)
        before = contents_of(set)
        entries = before['images'] || []
        ours, others = entries.partition { |entry| ios?(entry) }
        made = JSON.parse(icons['files'].first['text'])
        after = made.merge(before).merge('images' => made['images'] + others)
        pictures.each { |path, bytes| changes.write(File.join(set, File.basename(path)), bytes) }
        # Xcode warns of a picture no entry names.
        (names(ours) - names(after['images'])).each { |name| changes.remove(File.join(set, name)) }
        return if after.except('images') == before.except('images') && after['images'].tally == entries.tally

        changes.write(File.join(set, 'Contents.json'), "#{JSON.generate(after, indent: '  ', space: ' ', space_before: ' ', object_nl: "\n", array_nl: "\n")}\n")
      end

      def self.names(entries)
        entries.filter_map { |entry| entry['filename'] }.map { |name| File.basename(name) }.uniq
      end

      # Xcode takes an Icon Composer file of the set's name in its place, so the build would have the icon in there.
      def self.warnings(set)
        composer = File.join(File.dirname(set, 2), "#{File.basename(set, '.appiconset')}.icon")
        return [] unless File.exist?(composer)

        ["#{composer} is an Icon Composer icon: Xcode builds with it when it is in the app's target, not with #{File.basename(set)}. Take it out of the target to build with these icons."]
      end
    end
  end
end
