$LOAD_PATH.unshift(File.expand_path('../lib', __dir__))

require 'tmpdir'
require 'webmock/rspec'
require 'fastlane' # Action, ConfigItem, lane_context, UI
require 'fastlane/plugin/app_muster'
Fastlane.load_actions # gym's and gradle's SharedValues

WebMock.disable_net_connect!
WebMock.after_request { |request, _response| SpecWorld::REQUESTS << request }

# Dummy values only: an App Muster that isn't there, and made-up tokens with a right checksum.
module SpecWorld
  API = 'https://app.appmuster.test'.freeze
  R2 = 'https://0123456789abcdef.r2.example.test/wlm-files/uploads/ws-1'.freeze
  TOKEN = 'amu_FastlaneSpecToken00000000000002j2WZg'.freeze
  OTHER_TOKEN = 'amu_zZ9yY8xX7wW6vV5uU4tT3sS2rR1qQ01CQ5Xm'.freeze
  ENV_NAMES = %w[
    APP_MUSTER_UPLOAD_TOKEN APP_MUSTER_API_URL APP_MUSTER_FILE APP_MUSTER_FILES APP_MUSTER_SCREENSHOTS
    APP_MUSTER_PROJECT_PATH APP_MUSTER_RES_PATH APP_MUSTER_ICON_BADGE
    ACTIONS_ID_TOKEN_REQUEST_URL ACTIONS_ID_TOKEN_REQUEST_TOKEN APP_MUSTER_ID_TOKEN BITBUCKET_STEP_OIDC_TOKEN
  ].freeze
  # Every request made, in order (WebMock's registry counts identical requests as one); cleared before each test.
  REQUESTS = []
  R2_PUT = %r{\A#{Regexp.escape(R2)}/}
  COMPLETE = %r{\A#{Regexp.escape(API)}/api/v1/builds/[^/]+/complete\z}
  PART = %r{\A#{Regexp.escape(API)}/api/v1/builds/[^/]+/parts/\d+\z}
  EXCHANGE = "#{API}/api/v1/oidc/token".freeze

  def build_record(id, state, extra = {})
    { 'id' => id, 'state' => state, 'platform' => 'android', 'size' => 1, 'createdAt' => '2026-12-11T10:00:00.000Z' }.merge(extra)
  end

  def upload_of(id, md5_base64 = 'bWQ1')
    { 'method' => 'PUT', 'url' => "#{R2}/#{id}?X-Amz-Signature=dummy", 'headers' => { 'If-None-Match' => '*', 'Content-MD5' => md5_base64 }, 'expiresAt' => '2026-12-11T11:00:00.000Z' }
  end

  def json(status, body, headers = {})
    { status: status, body: JSON.generate(body), headers: { 'Content-Type' => 'application/json' }.merge(headers) }
  end

  def api_error(status, code, message = "#{code} said by the API", extra = {})
    json(status, { 'code' => code, 'message' => message }.merge(extra))
  end

  # A file of `bytes` named `name` in the test's folder.
  def file(name, bytes = "#{name} bytes")
    File.join(@dir, name).tap { |path| File.binwrite(path, bytes) }
  end

  # The lane a vendor's Fastfile would have, run by fastlane's own runner.
  def run_lane(body, platform: nil)
    lane = "lane :test do\n#{body}\nend"
    lane = "platform :#{platform} do\n#{lane}\nend" if platform
    Fastlane::FastFile.new.parse(lane).runner.execute(:test, platform)
  end

  def requests(method, path = nil)
    REQUESTS.select { |request| request.method == method && (path.nil? || request.uri.path == path) }
  end

  def lane_context
    Fastlane::Actions.lane_context
  end
end

RSpec.configure do |config|
  config.include(SpecWorld)
  config.around do |example|
    saved = SpecWorld::ENV_NAMES.to_h { |name| [name, ENV.fetch(name, nil)] }
    SpecWorld::ENV_NAMES.each { |name| ENV.delete(name) }
    Dir.mktmpdir('app-muster-spec') do |dir|
      @dir = dir
      example.run
    end
  ensure
    saved.each { |name, value| value.nil? ? ENV.delete(name) : ENV[name] = value }
  end
  config.before do
    Fastlane::Actions.lane_context.clear
    SpecWorld::REQUESTS.clear
    @waits = []
    allow_any_instance_of(Fastlane::AppMuster::Client).to receive(:sleep) { |_client, seconds| @waits << seconds }
  end
end
