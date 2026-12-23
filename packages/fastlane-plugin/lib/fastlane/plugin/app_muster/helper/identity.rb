require 'fastlane_core/ipa_file_analyser'
require 'zip'

module Fastlane
  module AppMuster
    # What a build file says it is (bundle ID or package name, version, build number), read on this machine as the CLI
    # does (packages/build-identity), so the declare names its app and build: App Muster finds the same file declared
    # before (a rerun goes on with the parts it has), refuses a build that can never ship before its bytes go, and lets a
    # CI run's credential upload only its repository's apps. An IPA is read by fastlane's own IpaFileAnalyser. What
    # can't be read is left out: App Muster reads every file on complete and says what is wrong with it.
    module Identity
      AAB_MANIFEST = 'base/manifest/AndroidManifest.xml'.freeze
      MAX_MANIFEST_BYTES = 4 * (1024**2)
      ANDROID = 'http://schemas.android.com/apk/res/android'.freeze
      VERSION_CODE_ID = 0x0101021b
      VERSION_NAME_ID = 0x0101021c

      # { bundleId:, version:, build: }, each nil when the file doesn't say it readably.
      def self.of(path)
        case File.extname(path).downcase
        when '.ipa' then ipa(path)
        when '.aab' then aab(path)
        else {}
        end
      rescue StandardError
        {}
      end

      def self.ipa(path)
        plist = FastlaneCore::IpaFileAnalyser.fetch_info_plist_file(path) || {}
        { bundleId: plist['CFBundleIdentifier'], version: plist['CFBundleShortVersionString'], build: plist['CFBundleVersion'] }.transform_values { |value| value&.to_s }
      end

      def self.aab(path)
        Zip::File.open(path) do |zip|
          entry = zip.find_entry(AAB_MANIFEST)
          return {} if entry.nil? || entry.size > MAX_MANIFEST_BYTES

          manifest(zip.read(entry))
        end
      end

      # The root <manifest> element's package, versionCode and versionName, as written (aapt2 keeps each attribute's
      # text). An AAB's manifest is aapt2's XmlNode message (frameworks/base/tools/aapt2/Resources.proto):
      # XmlNode { element = 1 }, XmlElement { name = 3, attribute = 4 },
      # XmlAttribute { namespace_uri = 1, name = 2, value = 3, resource_id = 5 }.
      def self.manifest(bytes)
        element = root_element(bytes)
        return {} unless element.include?([3, 'manifest'])

        element.each_with_object({}) do |(field, value), found|
          found.merge!(value_of(fields(value).to_h)) if field == 4
        end
      end

      # What one attribute of <manifest> says: { bundleId: }, { build: }, { version: } or nothing.
      def self.value_of(attribute)
        return { bundleId: text(attribute[3]) } if attribute[1].to_s.empty? && attribute[2] == 'package'
        return { build: version_code(attribute[3]) } if android?(attribute, 'versionCode', VERSION_CODE_ID)
        return { version: text(attribute[3]) } if android?(attribute, 'versionName', VERSION_NAME_ID)

        {}
      end

      # The fields of the XmlNode's element, or none.
      def self.root_element(bytes)
        root = fields(bytes).find { |field, _| field == 1 }
        root ? fields(root.last) : []
      end

      def self.android?(attribute, name, resource_id)
        attribute[5] == resource_id || (attribute[1] == ANDROID && attribute[2] == name)
      end

      # An attribute's text; a reference to a resource ("@string/…") is no value.
      def self.text(value)
        value.nil? || value.start_with?('@') ? nil : value.dup.force_encoding('UTF-8')
      end

      # The version code as decimal text, from "290" or "0x122".
      def self.version_code(value)
        case value.to_s.strip
        when /\A\d+\z/ then value.strip.to_i.to_s
        when /\A0x\h+\z/i then value.strip.to_i(16).to_s
        end
      end

      # A message's fields as [number, value]: the bytes of length-delimited ones, the number of varints, nil for the
      # fixed-size ones (skipped).
      def self.fields(bytes)
        bytes = bytes.b
        at = 0
        found = []
        while at < bytes.bytesize
          key, at = varint(bytes, at)
          value, at = field_at(bytes, at, key & 7)
          found << [key >> 3, value]
        end
        found
      end

      # One field's value and where the next one starts.
      def self.field_at(bytes, at, wire)
        case wire
        when 0 then varint(bytes, at)
        when 1 then [nil, at + 8]
        when 5 then [nil, at + 4]
        when 2
          length, at = varint(bytes, at)
          raise ArgumentError, 'cut off' if at + length > bytes.bytesize

          [bytes.byteslice(at, length), at + length]
        else raise ArgumentError, "wire type #{wire}"
        end
      end

      def self.varint(bytes, at)
        value = 0
        shift = 0
        loop do
          byte = bytes.getbyte(at)
          raise ArgumentError, 'cut off' if byte.nil? || shift > 63

          value |= (byte & 0x7f) << shift
          at += 1
          return [value, at] if byte < 0x80

          shift += 7
        end
      end
    end
  end
end
