require 'json'
require 'net/http'
require 'openssl'
require 'time'
require 'uri'

module Fastlane
  module AppMuster
    # The upload API over Net::HTTP (apps/cli/src/client.ts the Ruby way). Nothing raises: each call answers a Result,
    # its data or an ApiError with the HTTP status (0: nothing answered). Calls to App Muster carry the token and are
    # tried again on 429, 5xx (not `not-set-up`) and network errors; the PUT goes to the presigned URL with the signed
    # headers only, never the token, streamed from disk, as each part of a build sent in parts goes to App Muster with
    # the token. A CI run's credential that expires mid-upload is exchanged again once (`renew`).
    class Client
      ATTEMPTS = 5
      MAX_WAIT = 60
      PNG = "\x89PNG\r\n\x1A\n".b.freeze
      NETWORK_ERRORS = [SystemCallError, Timeout::Error, SocketError, IOError, OpenSSL::SSL::SSLError, Net::ProtocolError, Net::HTTPBadResponse].freeze

      # One part of a file for Net::HTTP's body_stream: `length` bytes from where the file is, read as the socket takes
      # them (IO.copy_stream fills the buffer it passes), never the whole part in memory.
      class PartReader
        def initialize(file, length)
          @file = file
          @left = length
        end

        def read(length = nil, buffer = nil)
          return nil if @left <= 0

          data = @file.read(length.nil? ? @left : [length, @left].min, buffer)
          @left -= data.bytesize if data
          data
        end
      end

      ApiError = Struct.new(:status, :code, :message, :field, :declared, :found, keyword_init: true) do
        def to_h
          super.compact.except(:status)
        end
      end

      Result = Struct.new(:data, :error)

      # How long before try `attempt` + 1, in seconds: what Retry-After asks (at most a minute), else 1, 2, 4, 8 …
      def self.backoff(attempt, retry_after = nil, now = Time.now)
        seconds = seconds_of(retry_after, now)
        return [seconds, MAX_WAIT].min if seconds && seconds >= 0

        [2**(attempt - 1), 30].min
      end

      # Retry-After as seconds (it may be a number or an HTTP date), nil when absent or unreadable.
      def self.seconds_of(retry_after, now)
        return nil if retry_after.nil? || retry_after.empty?

        Float(retry_after, exception: false) || (Time.httpdate(retry_after) - now)
      rescue ArgumentError
        nil
      end

      def self.worth_retrying?(error)
        return true if error.status.zero? || error.status == 429

        error.status >= 500 && error.code != 'not-set-up'
      end

      # token: nil for the calls that need none (exchanging a CI's token); renew: a fresh token when App Muster says
      # this one expired (a CI run's credential), or nil; sleeper: how to wait (tests record instead); on_retry: told
      # (what, error, seconds) before each wait.
      def initialize(api_url:, token:, timeout: 120, sleeper: ->(seconds) { sleep(seconds) }, on_retry: nil, attempts: ATTEMPTS, renew: nil)
        @base = URI(api_url.sub(%r{/+\z}, ''))
        @token = token
        @timeout = timeout
        @sleeper = sleeper
        @on_retry = on_retry
        @attempts = attempts
        @renew = renew
        @renewed = false
      end

      attr_reader :sleeper

      # Says what is coming; the answer has the upload URL or the parts to send, or the build already there for the
      # same file.
      def declare(request)
        call('declare', :post, '/api/v1/builds', request)
      end

      # A CI run's OpenID Connect token for a credential of its repository's apps: { token, expiresAt, workspace,
      # repository, apps }. Sent without a token.
      def exchange(oidc_token)
        call('exchange', :post, '/api/v1/oidc/token', { token: oidc_token })
      end

      # One part to App Muster: `length` bytes of the file from `offset`, streamed with the token, tried again on what
      # may pass (nothing answered, 429, 5xx, an answer cut off; the expired credential once renewed). A part sent again
      # replaces the earlier one, so sending it again after a lost answer is safe.
      def send_part(id, part, path, offset, length)
        uri = URI("#{@base}/api/v1/builds/#{URI.encode_www_form_component(id)}/parts/#{part}")
        attempt = 0
        loop do
          attempt += 1
          answer, retry_after = put_part(uri, path, offset, length)
          return Result.new(answer, nil) unless answer.kind_of?(ApiError)

          error = answer
          next if renew_on?(error)
          return Result.new(nil, error) if attempt >= @attempts || !(self.class.worth_retrying?(error) || error.code == 'bad-answer')

          wait = self.class.backoff(attempt, retry_after)
          @on_retry&.call("part #{part}", error, wait)
          @sleeper.call(wait)
        end
      end

      # After the PUT: App Muster checks the file and answers the verdict.
      def complete(id)
        call('complete', :post, "/api/v1/builds/#{URI.encode_www_form_component(id)}/complete")
      end

      def status(id)
        call('status', :get, "/api/v1/builds/#{URI.encode_www_form_component(id)}")
      end

      # Lists a screenshot folder's images; the answer has an upload URL for each one App Muster takes.
      def declare_screenshots(request)
        call('declare', :post, '/api/v1/screenshots', request)
      end

      # After the PUTs: App Muster checks and sorts the images and answers how many each size took.
      def complete_screenshots(id)
        call('complete', :post, "/api/v1/screenshots/#{URI.encode_www_form_component(id)}/complete")
      end

      # The files that give a project the app's icons: { app, images: [{ role, path, size, download }], files: [{ path,
      # text }] }.
      def icons(bundle_id, platform: nil, badge: nil)
        call('icons', :get, "/api/v1/icons?#{URI.encode_www_form({ bundleId: bundle_id, platform: platform, badge: badge }.compact)}")
      end

      # One of those images, by the path the list gives it: the PNG's bytes.
      def icon(download)
        call('icon', :get, download, nil, as: :png)
      end

      # The file to the presigned URL: the signed headers and its length, nothing else. One try: the caller declares
      # again for a fresh URL. 412: the file is there already (an earlier try's PUT landed). Answers
      # { ok: true, existed: } or { ok: false, error: }.
      def put(upload, path, size)
        uri = URI(upload['url'])
        File.open(path, 'rb') do |file|
          request = Net::HTTP::Put.new(uri.request_uri)
          upload.fetch('headers', {}).each { |name, value| request[name] = value }
          request['Content-Type'] ||= 'application/octet-stream'
          request.content_length = size
          request.body_stream = file
          response = http(uri).request(request)
          return { ok: true, existed: response.code == '412' } if response.kind_of?(Net::HTTPSuccess) || response.code == '412'

          { ok: false, error: error_of(response) }
        end
      rescue *NETWORK_ERRORS => e
        { ok: false, error: network_error(e, uri) }
      end

      private

      def call(what, method, path, body = nil, as: :json)
        attempt = 0
        loop do
          attempt += 1
          answer, retry_after = once(method, path, body, as)
          return Result.new(answer, nil) unless answer.kind_of?(ApiError)

          error = answer
          next if renew_on?(error)
          return Result.new(nil, error) if attempt >= @attempts || !self.class.worth_retrying?(error)

          wait = self.class.backoff(attempt, retry_after)
          @on_retry&.call(what, error, wait)
          @sleeper.call(wait)
        end
      end

      # Renews the token once when App Muster says it expired: true when there is a new one to try.
      def renew_on?(error)
        return false if error.code != 'token-expired' || @renewed || @renew.nil?

        @renewed = true
        fresh = @renew.call
        return false if fresh.nil?

        @token = fresh
        true
      end

      # One call: [data] or [ApiError, Retry-After].
      def once(method, path, body, as)
        uri = URI("#{@base}#{path}")
        request = (method == :post ? Net::HTTP::Post : Net::HTTP::Get).new(uri.request_uri)
        request['Authorization'] = "Bearer #{@token}" if @token
        request['Accept'] = as == :png ? 'image/png' : 'application/json'
        unless body.nil?
          request['Content-Type'] = 'application/json'
          request.body = JSON.generate(body)
        end
        answer_of(http(uri).request(request), "#{method.upcase} #{path}", as)
      rescue *NETWORK_ERRORS => e
        [network_error(e, uri)]
      end

      # One try of a part: the file opened again at the part, so a try after a failed one sends the same bytes.
      def put_part(uri, path, offset, length)
        File.open(path, 'rb') do |file|
          file.seek(offset)
          request = Net::HTTP::Put.new(uri.request_uri)
          request['Authorization'] = "Bearer #{@token}"
          request['Accept'] = 'application/json'
          request['Content-Type'] = 'application/octet-stream'
          request.content_length = length
          request.body_stream = PartReader.new(file, length)
          answer_of(http(uri).request(request), "PUT part #{uri.path.split('/').last}")
        end
      rescue *NETWORK_ERRORS => e
        [network_error(e, uri)]
      end

      # [data] for a success that is what was asked for (JSON, or a PNG's bytes), else [ApiError, Retry-After].
      def answer_of(response, what, as = :json)
        return [error_of(response), response['Retry-After']] unless response.kind_of?(Net::HTTPSuccess)
        return [JSON.parse(response.body)] if as == :json
        return [response.body.b] if response.body.to_s.b.start_with?(PNG)

        [bad_answer(response, what, 'a PNG')]
      rescue JSON::ParserError
        [bad_answer(response, what, 'JSON')]
      end

      def bad_answer(response, what, wanted)
        ApiError.new(status: response.code.to_i, code: 'bad-answer', message: "#{what} answered #{response.code} with something that isn't #{wanted}.")
      end

      def http(uri)
        Net::HTTP.new(uri.host, uri.port).tap do |http|
          http.use_ssl = uri.scheme == 'https'
          http.open_timeout = @timeout
          http.read_timeout = @timeout
          http.write_timeout = @timeout
        end
      end

      def network_error(error, uri)
        origin = uri ? URI.join(uri.to_s, '/').to_s.chomp('/') : 'App Muster'
        ApiError.new(status: 0, code: 'network', message: "Couldn't reach #{origin}: #{error.message}")
      end

      # The API's { code, message }, or for anything else (a proxy's page, S3's XML) what it said.
      def error_of(response)
        status = response.code.to_i
        text = response.body.to_s
        begin
          body = JSON.parse(text)
          if body.kind_of?(Hash) && body['code'].kind_of?(String) && body['message'].kind_of?(String)
            return ApiError.new(status: status, code: body['code'], message: body['message'], field: body['field'], declared: body['declared'], found: body['found'])
          end
        rescue JSON::ParserError
          # Not JSON: S3's XML or a proxy's page.
        end
        s3 = %r{<Code>([^<]+)</Code>(?:.*?<Message>([^<]+)</Message>)?}m.match(text)
        return ApiError.new(status: status, code: s3[1], message: s3[2] || s3[1]) if s3

        ApiError.new(status: status, code: 'bad-answer', message: "#{response.code} #{response.message}".strip)
      end
    end
  end
end
