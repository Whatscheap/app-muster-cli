require 'credentials_manager/appfile_config'
require 'fastlane_core/configuration/config_item'
require 'fastlane_core/ui/ui'
require 'uri'
require_relative 'client'
require_relative 'errors'
require_relative 'oidc'
require_relative 'token'

module Fastlane
  module AppMuster
    # What every action of the plugin needs to talk to App Muster: its three options, the client signed in with them,
    # the app a lane is about, and how a failure reads.
    module Connection
      DEFAULT_API_URL = 'https://app.appmuster.com'.freeze
      LOCAL_HOSTS = %w[localhost 127.0.0.1 [::1] ::1].freeze

      def self.options
        [
          FastlaneCore::ConfigItem.new(key: :api_token, env_name: 'APP_MUSTER_UPLOAD_TOKEN', optional: true, sensitive: true, code_gen_sensitive: true,
                                       description: 'An upload token from Integrations › Upload tokens. Without one, in CI the job\'s OpenID Connect token is exchanged for one'),
          FastlaneCore::ConfigItem.new(key: :api_url, env_name: 'APP_MUSTER_API_URL', default_value: DEFAULT_API_URL,
                                       description: 'App Muster\'s address',
                                       verify_block: proc { |value| (problem = api_url_problem(value)) && UI.user_error!(problem) }),
          FastlaneCore::ConfigItem.new(key: :timeout, type: Integer, default_value: 120,
                                       description: 'Seconds a call may go without progress before it is tried again',
                                       verify_block: proc { |value| UI.user_error!('timeout is a number of seconds above 0.') unless value.positive? })
        ]
      end

      # The upload API's client: with the token given (api_token, else APP_MUSTER_UPLOAD_TOKEN), after its offline
      # check, so nothing is sent with a mistyped one; else with the credential the CI run's OpenID Connect token is
      # exchanged for, exchanged again when it expires mid-upload.
      def self.client(params)
        token = params[:api_token].to_s
        options = { api_url: params[:api_url], timeout: params[:timeout], on_retry: method(:retrying) }
        unless token.empty?
          problem = Token.problem(token)
          UI.user_error!(failure_line('Upload token', problem, Errors.meaning(problem))) if problem
          return Client.new(token: token, **options)
        end

        credential = ci_credential(options)
        UI.user_error!(failure_line('Upload token', credential[:code], credential[:message])) if credential[:code]
        UI.message("Signed in from #{credential[:ci]} for #{credential[:repository]}")
        Client.new(token: credential[:token], renew: -> { ci_credential(options)[:token] }, **options)
      end

      # The CI's OpenID Connect token exchanged for a credential ({ ci:, token:, repository: }), or why there is none
      # ({ code:, message: }): no CI token, the CI gave none, or App Muster refused it.
      def self.ci_credential(options)
        oidc = Oidc.ci_token(ENV, timeout: options[:timeout])
        return { code: 'token-missing', message: Errors.meaning('token-missing') } if oidc.nil?
        return { code: 'oidc-invalid', message: "#{oidc[:problem]} Give the job permission to make one (GitHub: permissions: id-token: write)." } if oidc[:problem]

        answer = Client.new(token: nil, **options).exchange(oidc[:token])
        return { code: answer.error.code, message: answer.error.message } if answer.error

        { ci: oidc[:ci], token: answer.data['token'], repository: answer.data['repository'] }
      end

      # The app a lane is about: the one it names, else the Appfile's. In an Android lane the Appfile's package name goes
      # first, as a project of both platforms has both.
      def self.app_identifier(params, platform, what)
        keys = platform.to_s == 'android' ? [:package_name, :app_identifier] : [:app_identifier, :package_name]
        named = params[:app_identifier].to_s
        found = named.empty? ? keys.lazy.filter_map { |key| CredentialsManager::AppfileConfig.try_fetch_value(key) }.first : named
        found || UI.user_error!("Name the app the #{what} are for: app_identifier, or app_identifier or package_name in the Appfile.")
      end

      def self.retrying(what, error, wait)
        UI.important("#{what}: #{error.code} (#{error.status.zero? ? 'no answer' : error.status}), trying again in #{wait.ceil} s")
      end

      def self.failure_line(name, code, message)
        "#{name}: #{code}\n  #{message}\n  Fix: #{Errors.fix(code)}"
      end

      def self.api_url_problem(value)
        uri = URI(value.to_s)
        return nil if uri.scheme == 'https' && uri.host
        return nil if uri.scheme == 'http' && LOCAL_HOSTS.include?(uri.host)

        'api_url must start with https:// (http:// only for localhost).'
      rescue URI::InvalidURIError
        "api_url #{value} isn't a URL."
      end
    end
  end
end
