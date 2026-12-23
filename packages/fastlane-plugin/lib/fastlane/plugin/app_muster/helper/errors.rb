require 'fastlane_core/ui/ui'
require 'json'

module Fastlane
  UI = FastlaneCore::UI unless Fastlane.const_defined?(:UI)

  module AppMuster
    # What each error code means and its fix: errors.json, written from the tables the API, the CLI and the docs use
    # (scripts/errors.ts), so a lane says what the docs' troubleshooting says.
    module Errors
      UNKNOWN_FIX = 'Run the lane again. If it keeps failing, contact support.'.freeze

      def self.codes
        @codes ||= JSON.parse(File.read(File.expand_path('../errors.json', __dir__)))['codes'].freeze
      end

      def self.meaning(code)
        codes.dig(code, 'meaning') || code
      end

      def self.fix(code)
        codes.dig(code, 'fix') || UNKNOWN_FIX
      end
    end
  end
end
