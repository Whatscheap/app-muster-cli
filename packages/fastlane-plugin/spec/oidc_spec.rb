describe 'Uploads from CI without a token' do
  let(:declare_url) { "#{SpecWorld::API}/api/v1/builds" }
  let(:github_tokens) { 'https://pipelines.actions.test/token' }
  let(:credential) { SpecWorld::OTHER_TOKEN }

  # GitHub Actions' variables for a job with `permissions: id-token: write` (dummy values).
  def on_github
    ENV['ACTIONS_ID_TOKEN_REQUEST_URL'] = "#{github_tokens}?api-version=2.0"
    ENV['ACTIONS_ID_TOKEN_REQUEST_TOKEN'] = 'runner-request-token'
  end

  # GitHub's token endpoint: the run's token for the audience asked, with the runner's request token.
  def github_gives(*values)
    answers = values.map { |value| json(200, 'value' => value) }
    stub_request(:get, github_tokens).with(query: { 'api-version' => '2.0', 'audience' => 'app-muster' }, headers: { 'Authorization' => 'bearer runner-request-token' }).to_return(*answers)
  end

  # App Muster's exchange: each CI token for the next credential.
  def exchange_gives(*credentials)
    stub_request(:post, SpecWorld::EXCHANGE).to_return(*credentials.map { |value| json(200, 'token' => value, 'expiresAt' => '2026-12-11T11:00:00.000Z', 'workspace' => { 'id' => 'ws-1', 'name' => 'Harbor Labs' }, 'repository' => 'harbor-labs/fleet', 'apps' => ['com.example.harbor']) })
  end

  def accept_builds
    stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
    stub_request(:put, SpecWorld::R2_PUT).to_return(status: 200)
    stub_request(:post, SpecWorld::COMPLETE).to_return(json(200, build_record('bld-1', 'held')))
  end

  def upload(options = "api_url: '#{SpecWorld::API}'")
    run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})")
  end

  def exchanged
    requests(:post, '/api/v1/oidc/token').map { |request| JSON.parse(request.body)['token'] }
  end

  def authorizations(path)
    requests(:post, path).map { |request| request.headers['Authorization'] }
  end

  before { allow(FastlaneCore::UI).to receive(:message) }

  it "exchanges GitHub Actions' token, made for App Muster, for a credential, and uploads with it" do
    on_github
    github_gives('github-run-jwt')
    exchange_gives(credential)
    accept_builds
    upload
    expect(exchanged).to eq(['github-run-jwt'])
    expect(requests(:post, '/api/v1/oidc/token').first.headers).not_to have_key('Authorization')
    expect(authorizations('/api/v1/builds')).to eq(["Bearer #{credential}"])
    expect(FastlaneCore::UI).to have_received(:message).with(%r{GitHub Actions.*harbor-labs/fleet})
    expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(['bld-1'])
  end

  { 'GitLab CI' => 'APP_MUSTER_ID_TOKEN', 'Bitbucket Pipelines' => 'BITBUCKET_STEP_OIDC_TOKEN' }.each do |ci, variable|
    it "reads #{ci}'s token from #{variable}" do
      ENV[variable] = "#{variable}-jwt"
      exchange_gives(credential)
      accept_builds
      upload
      expect(exchanged).to eq(["#{variable}-jwt"])
      expect(authorizations('/api/v1/builds')).to eq(["Bearer #{credential}"])
      expect(FastlaneCore::UI).to have_received(:message).with(/#{ci}/)
    end
  end

  it "takes api_token over APP_MUSTER_UPLOAD_TOKEN, and either over the CI's token" do
    on_github
    ENV['APP_MUSTER_ID_TOKEN'] = 'gitlab-jwt'
    ENV['APP_MUSTER_UPLOAD_TOKEN'] = SpecWorld::OTHER_TOKEN
    accept_builds
    upload("api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}'")
    upload
    expect(authorizations('/api/v1/builds')).to eq(["Bearer #{SpecWorld::TOKEN}", "Bearer #{SpecWorld::OTHER_TOKEN}"])
    expect(a_request(:any, /oidc|pipelines/)).not_to have_been_made
  end

  it 'fails the lane before any upload when GitHub gives no token, naming the permission' do
    on_github
    stub_request(:get, /pipelines\.actions\.test/).to_return(status: 403, body: '{"message": "Forbidden"}').then.to_return(json(200, 'count' => 1)).then.to_raise(SocketError.new('getaddrinfo failed'))
    3.times do
      expect { upload }.to raise_error(FastlaneCore::Interface::FastlaneError, /\AUpload token: oidc-invalid\n.*id-token: write/)
    end
    expect(a_request(:any, /appmuster/)).not_to have_been_made
  end

  it 'fails the lane before any upload when App Muster refuses the run, with its message and the fix' do
    ENV['BITBUCKET_STEP_OIDC_TOKEN'] = 'feature-branch-jwt'
    { 403 => 'oidc-refused', 401 => 'oidc-invalid' }.each do |status, code|
      stub_request(:post, SpecWorld::EXCHANGE).to_return(api_error(status, code, 'Runs on feature can’t upload.'))
      expect { upload }.to raise_error(FastlaneCore::Interface::FastlaneError, "Upload token: #{code}\n  Runs on feature can’t upload.\n  Fix: #{Fastlane::AppMuster::Errors.fix(code)}")
    end
    expect(a_request(:post, declare_url)).not_to have_been_made
  end

  it 'exchanges again when the credential expires mid-upload, once' do
    on_github
    github_gives('github-run-jwt', 'github-run-jwt-2')
    exchange_gives(credential, SpecWorld::TOKEN)
    accept_builds
    stub_request(:post, SpecWorld::COMPLETE).to_return(api_error(401, 'token-expired')).then.to_return(json(200, build_record('bld-1', 'held')))
    upload
    expect(exchanged).to eq(%w[github-run-jwt github-run-jwt-2])
    expect(authorizations('/api/v1/builds/bld-1/complete')).to eq(["Bearer #{credential}", "Bearer #{SpecWorld::TOKEN}"])

    SpecWorld::REQUESTS.clear
    stub_request(:post, SpecWorld::COMPLETE).to_return(api_error(401, 'token-expired'))
    expect { upload }.to raise_error(FastlaneCore::Interface::FastlaneError, /harbor\.aab: token-expired/)
    expect(exchanged.length).to eq(2)
  end

  it 'never exchanges for a token that was given' do
    on_github
    accept_builds
    stub_request(:post, SpecWorld::COMPLETE).to_return(api_error(401, 'token-expired'))
    expect { upload("api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}'") }.to raise_error(FastlaneCore::Interface::FastlaneError, /harbor\.aab: token-expired/)
    expect(a_request(:any, /oidc|pipelines/)).not_to have_been_made
  end
end

describe Fastlane::AppMuster::Oidc do
  it 'is nil outside a CI that hands out a token, and GitHub goes first' do
    expect(described_class.ci_token({})).to be_nil
    expect(described_class.ci_token({ 'ACTIONS_ID_TOKEN_REQUEST_URL' => 'https://pipelines.actions.test/token', 'APP_MUSTER_ID_TOKEN' => '' })).to be_nil
    stub_request(:get, 'https://pipelines.actions.test/token?audience=app-muster').to_return(json(200, 'value' => 'github-jwt'))
    env = { 'ACTIONS_ID_TOKEN_REQUEST_URL' => 'https://pipelines.actions.test/token?audience=someone-else', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN' => 'r', 'APP_MUSTER_ID_TOKEN' => 'gitlab-jwt', 'BITBUCKET_STEP_OIDC_TOKEN' => 'bb-jwt' }
    expect(described_class.ci_token(env)).to eq(ci: 'GitHub Actions', token: 'github-jwt')
    expect(described_class.ci_token(env.except('ACTIONS_ID_TOKEN_REQUEST_TOKEN'))).to eq(ci: 'GitLab CI', token: 'gitlab-jwt')
  end
end
