require 'json'
require 'net/http'
require 'uri'
require_relative 'client'

module Fastlane
  module AppMuster
    # A CI run's OpenID Connect token, for uploads from CI without an upload token (apps/cli/src/credentials.ts
    # ciOidcToken): how each CI hands it to a step. App Muster exchanges it for an hour's credential of the run's
    # repository's apps.
    module Oidc
      # packages/domain CI_OIDC_AUDIENCE: the audience App Muster takes.
      AUDIENCE = 'app-muster'.freeze
      # packages/domain GITLAB_ID_TOKEN_VARIABLE: the variable the job's id_tokens names.
      GITLAB_VARIABLE = 'APP_MUSTER_ID_TOKEN'.freeze
      BITBUCKET_VARIABLE = 'BITBUCKET_STEP_OIDC_TOKEN'.freeze
      GITHUB_URL = 'ACTIONS_ID_TOKEN_REQUEST_URL'.freeze
      GITHUB_REQUEST_TOKEN = 'ACTIONS_ID_TOKEN_REQUEST_TOKEN'.freeze

      # { ci:, token: }, { ci:, problem: } when the CI gave none, or nil outside a CI that hands one out.
      def self.ci_token(env = ENV, timeout: 30)
        return github(env[GITHUB_URL], env[GITHUB_REQUEST_TOKEN], timeout) if present?(env[GITHUB_URL]) && present?(env[GITHUB_REQUEST_TOKEN])
        return { ci: 'GitLab CI', token: env[GITLAB_VARIABLE] } if present?(env[GITLAB_VARIABLE])
        return { ci: 'Bitbucket Pipelines', token: env[BITBUCKET_VARIABLE] } if present?(env[BITBUCKET_VARIABLE])

        nil
      end

      def self.present?(value)
        !value.nil? && !value.empty?
      end

      # GitHub Actions makes one on request, for the audience asked, when the job has `permissions: id-token: write`.
      def self.github(url, request_token, timeout)
        uri = URI(url)
        uri.query = URI.encode_www_form(URI.decode_www_form(uri.query || '').to_h.merge('audience' => AUDIENCE))
        request = Net::HTTP::Get.new(uri.request_uri)
        request['Authorization'] = "bearer #{request_token}"
        request['Accept'] = 'application/json'
        http = Net::HTTP.new(uri.host, uri.port)
        http.use_ssl = uri.scheme == 'https'
        http.open_timeout = timeout
        http.read_timeout = timeout
        response = http.request(request)
        value = begin
          JSON.parse(response.body.to_s)['value']
        rescue JSON::ParserError, TypeError
          nil
        end
        return { ci: 'GitHub Actions', token: value } if response.kind_of?(Net::HTTPSuccess) && value.kind_of?(String)

        { ci: 'GitHub Actions', problem: "GitHub Actions gave no OpenID Connect token (#{response.code})." }
      rescue *Client::NETWORK_ERRORS, URI::InvalidURIError => e
        { ci: 'GitHub Actions', problem: "GitHub Actions gave no OpenID Connect token: #{e.message}" }
      end
    end
  end
end
