require 'digest'
require_relative 'client'
require_relative 'errors'
require_relative 'identity'

module Fastlane
  module AppMuster
    # One file to App Muster (apps/cli/src/upload.ts uploadOne): its MD5, the declare, then the bytes: in one PUT to the
    # presigned URL (again with a fresh URL if it fails, three times), or over 64 MiB in parts through App Muster, each
    # part's SHA-256 declared so App Muster keeps only the bytes that were meant. Then complete, whose answer is the
    # verdict. Without wait, a file in one PUT isn't completed (App Muster checks it within 5 minutes); parts always
    # are: nobody else puts them together.
    #
    # Parts App Muster has are never sent again: a rerun declares the same file and the answer lists the parts in.
    class Uploader
      PUT_ATTEMPTS = 3
      # packages/domain upload-parts.ts: over MULTIPART_FROM_BYTES a build goes in parts of UPLOAD_PART_BYTES, up to
      # MAX_PARTS_UPLOAD_BYTES.
      MULTIPART_FROM_BYTES = 64 * (1024**2)
      PART_BYTES = 32 * (1024**2)
      MAX_PARTS_UPLOAD_BYTES = 16 * (1024**3)
      CHUNK = 1024**2
      # Codes after which declaring again starts a session of our own: another token or run took it, or it ran out.
      START_AGAIN = %w[not-your-upload upload-expired parts-missing].freeze
      # States that mean App Muster took the build: in an app's pool, or a release has it.
      ACCEPTED = %w[held claimed sending in-store].freeze
      PLATFORMS = { '.ipa' => 'ios', '.aab' => 'android' }.freeze

      # outcome: :accepted, :refused (409, 422 …: this build), :auth (401, 403: the token) or :unreachable (network or
      # server, after the retries). Auth and unreachable stop the files still to go: they'd fail the same way.
      FileResult = Struct.new(:file, :outcome, :build, :error, keyword_init: true)

      def self.platform_of(path)
        PLATFORMS[File.extname(path).downcase]
      end

      # The outcome an error's HTTP status means (0: nothing answered).
      def self.outcome_of(status)
        return :auth if [401, 403].include?(status)
        return :refused if status.between?(400, 499) && ![408, 429].include?(status)

        :unreachable
      end

      # The file's MD5 and, given a part size, each part's SHA-256 in hex: one pass, a megabyte at a time.
      def self.digests_of(path, part_size = nil)
        md5 = Digest::MD5.new
        sha256 = []
        File.open(path, 'rb') do |file|
          buffer = String.new(capacity: CHUNK)
          loop do
            part = Digest::SHA256.new
            left = part_size || Float::INFINITY
            while left.positive? && file.read([CHUNK, left].min, buffer)
              md5.update(buffer)
              part.update(buffer) if part_size
              left -= buffer.bytesize
            end
            sha256 << part.hexdigest if part_size && left < part_size
            break if left.positive?
          end
        end
        { md5: md5.hexdigest, sha256: sha256 }
      end

      # on_put_retry: told (error, seconds) before the PUT is tried again; on_parts: told what the parts came to.
      def initialize(client, wait: true, on_put_retry: nil, on_parts: nil)
        @client = client
        @wait = wait
        @on_put_retry = on_put_retry
        @on_parts = on_parts
      end

      # identity: what the lane says the file is ({ bundleId:, version:, build: }, each optional), declared so a build
      # that can never ship is refused before its bytes go.
      def upload(path, identity = {})
        size = File.size(path)
        return refused(path, Client::ApiError.new(status: 0, code: 'too-large', message: Errors.meaning('too-large')), :refused) if size > MAX_PARTS_UPLOAD_BYTES

        request = request_of(path, size, identity)
        (1..).each do |attempt|
          declared = @client.declare(request)
          return refused(path, declared.error) if declared.error

          build = declared.data
          # The same file was uploaded before: its record answers.
          return verdict(path, build) unless build['upload'] || build['parts']

          result = build['parts'] ? in_parts(path, size, build, attempt) : in_one_put(path, size, build, attempt)
          return result if result
        end
      end

      private

      # The declare call's body: the identity the file says, with what the lane gave over it; over 64 MiB each part's
      # SHA-256.
      def request_of(path, size, identity)
        in_parts = size > MULTIPART_FROM_BYTES
        digests = self.class.digests_of(path, in_parts ? PART_BYTES : nil)
        identity = Identity.of(path).merge(identity.compact)
        request = { platform: self.class.platform_of(path), size: size, md5: digests[:md5] }.merge(identity.compact)
        in_parts ? request.merge(parts: { size: PART_BYTES, sha256: digests[:sha256] }) : request
      end

      # The parts App Muster doesn't have, then complete. nil: declare again (a session of our own).
      def in_parts(path, size, build, attempt)
        error = send_parts(path, size, build)
        unless error
          completed = @client.complete(build['id'])
          return verdict(path, completed.data, waited: true) unless completed.error

          error = completed.error
        end
        return refused(path, error) if !START_AGAIN.include?(error.code) || attempt >= PUT_ATTEMPTS

        @on_parts&.call("parts: #{error.code}, declaring again")
        nil
      end

      # Each part not in `done`, one after another: the first error, or nil.
      def send_parts(path, size, build)
        parts = build['parts']
        done = parts['done'] || []
        @on_parts&.call("parts: #{done.length} of #{parts['count']} in App Muster already") unless done.empty?
        (1..parts['count']).each do |part|
          next if done.include?(part)

          offset = (part - 1) * parts['size']
          sent = @client.send_part(build['id'], part, path, offset, [parts['size'], size - offset].min)
          return sent.error if sent.error

          @on_parts&.call("parts: #{sent.data['done'].length} of #{parts['count']}")
        end
        nil
      end

      # The file in one PUT to the presigned URL. nil: declare again for a fresh URL, after a wait.
      def in_one_put(path, size, build, attempt)
        put = @client.put(build['upload'], path, size)
        return finish(path, build) if put[:ok]
        return refused(path, put[:error], :unreachable) if attempt >= PUT_ATTEMPTS

        wait = Client.backoff(attempt)
        @on_put_retry&.call(put[:error], wait)
        @client.sleeper.call(wait)
        nil
      end

      def finish(path, build)
        return verdict(path, build) unless @wait

        completed = @client.complete(build['id'])
        return refused(path, completed.error) if completed.error

        verdict(path, completed.data)
      end

      # A build's state as a result: accepted, or (rejected, failed, expired) refused with its reason. waited: the
      # answer is complete's, so a build still waiting for its file isn't taken.
      def verdict(path, build, waited: @wait)
        status = build.except('upload', 'parts')
        return FileResult.new(file: path, outcome: :accepted, build: status) if ACCEPTED.include?(status['state']) || (!waited && status['state'] == 'awaiting-upload')

        reason = status['reason'] || { 'code' => status['state'], 'message' => "The upload is #{status['state']}." }
        error = Client::ApiError.new(status: 0, code: reason['code'], message: reason['message'], field: reason['field'], declared: reason['declared'], found: reason['found'])
        FileResult.new(file: path, outcome: :refused, build: status, error: error)
      end

      def refused(path, error, outcome = self.class.outcome_of(error.status))
        FileResult.new(file: path, outcome: outcome, error: error)
      end
    end
  end
end
