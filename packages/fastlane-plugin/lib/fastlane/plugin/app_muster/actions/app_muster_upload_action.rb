require 'credentials_manager/appfile_config'
require 'fastlane/action'
require 'fastlane/boolean'
require 'fastlane_core/configuration/config_item'
require 'uri'
require_relative '../helper/client'
require_relative '../helper/errors'
require_relative '../helper/oidc'
require_relative '../helper/screenshots'
require_relative '../helper/token'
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
    # the brand's Prepare for review › Images instead (helper/screenshots.rb). Only fastlane's options, lane_context and
    # UI are used; the HTTP calls are the plugin's own (helper/client.rb).
    class AppMusterUploadAction < Action
      DEFAULT_API_URL = 'https://app.appmuster.com'.freeze
      LOCAL_HOSTS = %w[localhost 127.0.0.1 [::1] ::1].freeze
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
        client = client_of(params)
        uploader = AppMuster::Uploader.new(client, wait: params[:wait], on_put_retry: ->(error, wait) { retrying('upload', error, wait) }, on_parts: ->(text) { UI.message(text) })
        results = upload_all(uploader, files, identity_of(params))

        accepted = results.select { |result| result.outcome == :accepted }
        lane_context[SharedValues::APP_MUSTER_BUILD_IDS] = accepted.map { |result| result.build['id'] }
        lane_context[SharedValues::APP_MUSTER_BUILD_URLS] = accepted.map { |result| result.build['url'] }
        failed = results - accepted
        UI.user_error!(failed.map { |result| failure_line(File.basename(result.file), result.error.code, result.error.message) }.join("\n")) unless failed.empty?
        accepted.map(&:build)
      end

      # The upload API's client: with the token given (api_token, else APP_MUSTER_UPLOAD_TOKEN), after its offline
      # check, so nothing is sent with a mistyped one; else with the credential the CI run's OpenID Connect token is
      # exchanged for, exchanged again when it expires mid-upload.
      def self.client_of(params)
        token = params[:api_token].to_s
        options = { api_url: params[:api_url], timeout: params[:timeout], on_retry: method(:retrying) }
        unless token.empty?
          problem = AppMuster::Token.problem(token)
          UI.user_error!(failure_line('Upload token', problem, AppMuster::Errors.meaning(problem))) if problem
          return AppMuster::Client.new(token: token, **options)
        end

        credential = ci_credential(options)
        UI.user_error!(failure_line('Upload token', credential[:code], credential[:message])) if credential[:code]
        UI.message("Signed in from #{credential[:ci]} for #{credential[:repository]}")
        AppMuster::Client.new(token: credential[:token], renew: -> { ci_credential(options)[:token] }, **options)
      end

      # The CI's OpenID Connect token exchanged for a credential ({ ci:, token:, repository: }), or why there is none
      # ({ code:, message: }): no CI token, the CI gave none, or App Muster refused it.
      def self.ci_credential(options)
        oidc = AppMuster::Oidc.ci_token(ENV, timeout: options[:timeout])
        return { code: 'token-missing', message: AppMuster::Errors.meaning('token-missing') } if oidc.nil?
        return { code: 'oidc-invalid', message: "#{oidc[:problem]} Give the job permission to make one (GitHub: permissions: id-token: write)." } if oidc[:problem]

        answer = AppMuster::Client.new(token: nil, **options).exchange(oidc[:token])
        return { code: answer.error.code, message: answer.error.message } if answer.error

        { ci: oidc[:ci], token: answer.data['token'], repository: answer.data['repository'] }
      end

      # A screenshot folder, for the app app_identifier (else the Appfile) names, on the platform block's platform.
      def self.upload_screenshots(params)
        folder = params[:screenshots].to_s
        bundle_id = screenshots_app(folder, params)
        screenshots = AppMuster::Screenshots.new(client_of(params), on_put_retry: ->(path, error, wait) { retrying("upload #{path}", error, wait) })
        platform = lane_context[PLATFORM_NAME]
        result = screenshots.upload(folder, bundle_id: bundle_id, platform: [:ios, :android].include?(platform) ? platform.to_s : nil)
        UI.user_error!(failure_line(File.basename(folder), result.error.code, result.error.message)) unless result.outcome == :accepted

        report_screenshots(folder, result.set)
        lane_context[SharedValues::APP_MUSTER_SCREENSHOTS_URL] = result.set['url']
        result.set
      end

      # Before any call: the folder there, and the app it is for.
      def self.screenshots_app(folder, params)
        UI.user_error!("#{folder} isn't a folder.") unless File.directory?(folder)
        UI.user_error!('wait is for builds: a screenshot folder is checked as it is uploaded.') unless params[:wait]
        bundle_id = params[:app_identifier] || CredentialsManager::AppfileConfig.try_fetch_value(:app_identifier) || CredentialsManager::AppfileConfig.try_fetch_value(:package_name)
        UI.user_error!('Name the app the screenshots are for: app_identifier, or app_identifier or package_name in the Appfile.') unless bundle_id
        bundle_id
      end

      # The brand and language, how many each size took and the link; then what was left out.
      def self.report_screenshots(folder, set)
        counts = %w[iphone ipad android].filter_map { |size| "#{size} #{set['counts'][size]}" if set.dig('counts', size) }.join('  ')
        UI.success("#{File.basename(folder)}  #{set['brand']} #{set['locale']}  #{counts}  #{set['url'] || set['id']}")
        skipped = set['files'].filter_map { |file| file['skipped'] }.tally
        UI.message("Left out: #{skipped.map { |why, count| "#{count} #{why}" }.join(', ')}") unless skipped.empty?
      end

      # What the lane says the files are, declared with each so a build that can never ship is refused before it goes.
      def self.identity_of(params)
        { bundleId: params[:app_identifier], version: params[:version]&.to_s, build: params[:build_number]&.to_s }
      end

      def self.retrying(what, error, wait)
        UI.important("#{what}: #{error.code} (#{error.status.zero? ? 'no answer' : error.status}), trying again in #{wait.ceil} s")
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
          UI.error(failure_line(name, result.error.code, result.error.message))
        end
      end

      def self.failure_line(name, code, message)
        "#{name}: #{code}\n  #{message}\n  Fix: #{AppMuster::Errors.fix(code)}"
      end

      def self.api_url_problem(value)
        uri = URI(value.to_s)
        return nil if uri.scheme == 'https' && uri.host
        return nil if uri.scheme == 'http' && LOCAL_HOSTS.include?(uri.host)

        'api_url must start with https:// (http:// only for localhost).'
      rescue URI::InvalidURIError
        "api_url #{value} isn't a URL."
      end

      def self.description
        'Hands IPAs and AABs to App Muster, every flavour one Gradle call built in one step, and store screenshots'
      end

      def self.details
        'Each file goes into its app\'s pool in App Muster, where a release takes it to the stores. A screenshots folder (Maestro, or fastlane snapshot and screengrab) goes to the brand\'s Prepare for review › Images. The lane fails when App Muster refuses a build or a folder, naming the code and the fix.'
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
                                       description: 'A folder of store screenshots Maestro or fastlane wrote, for the brand\'s Images, instead of builds'),
          FastlaneCore::ConfigItem.new(key: :app_identifier, optional: true,
                                       description: 'The bundle ID or package name the file must have (one file only), or the app the screenshots are for'),
          FastlaneCore::ConfigItem.new(key: :version, optional: true, skip_type_validation: true,
                                       description: 'The version every file must have'),
          FastlaneCore::ConfigItem.new(key: :build_number, optional: true, skip_type_validation: true,
                                       description: 'The build number (CFBundleVersion or versionCode) every file must have'),
          FastlaneCore::ConfigItem.new(key: :api_token, env_name: 'APP_MUSTER_UPLOAD_TOKEN', optional: true, sensitive: true, code_gen_sensitive: true,
                                       description: 'An upload token from Integrations › Upload tokens. Without one, in CI the job\'s OpenID Connect token is exchanged for one'),
          FastlaneCore::ConfigItem.new(key: :api_url, env_name: 'APP_MUSTER_API_URL', default_value: DEFAULT_API_URL,
                                       description: 'App Muster\'s address',
                                       verify_block: proc { |value| (problem = api_url_problem(value)) && UI.user_error!(problem) }),
          FastlaneCore::ConfigItem.new(key: :wait, type: Boolean, default_value: true,
                                       description: 'Wait for App Muster to check each file; false: upload and go on'),
          FastlaneCore::ConfigItem.new(key: :timeout, type: Integer, default_value: 120,
                                       description: 'Seconds a call may go without progress before it is tried again',
                                       verify_block: proc { |value| UI.user_error!('timeout is a number of seconds above 0.') unless value.positive? })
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
        'The builds App Muster took: one hash per file (id, state, platform, size, identity, url, waitingRelease); with screenshots, the set (counts per size, locale, url)'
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
