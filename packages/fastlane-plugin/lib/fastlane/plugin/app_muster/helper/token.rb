require 'zlib'

module Fastlane
  module AppMuster
    # Upload tokens are `amu_` + 30 Base62 characters + a 6-character Base62 CRC32 of those 30 (packages/domain
    # uploadTokenFormatProblem), so a cut or mistyped token fails here, before any file is read or call made.
    module Token
      PREFIX = 'amu_'.freeze
      BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.freeze
      BODY_LENGTH = 30
      CHECKSUM_LENGTH = 6
      PATTERN = /\A#{PREFIX}[0-9A-Za-z]{#{BODY_LENGTH + CHECKSUM_LENGTH}}\z/

      # 'token-missing', 'token-malformed', or nil for a token that may be real.
      def self.problem(value)
        return 'token-missing' if value.nil? || value.empty?
        return 'token-malformed' unless PATTERN.match?(value)

        body = value[PREFIX.length, BODY_LENGTH]
        value[-CHECKSUM_LENGTH..] == checksum(body) ? nil : 'token-malformed'
      end

      def self.checksum(body)
        value = Zlib.crc32(body)
        Array.new(CHECKSUM_LENGTH) do
          digit = BASE62[value % 62]
          value /= 62
          digit
        end.reverse.join
      end
    end
  end
end
