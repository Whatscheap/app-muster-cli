describe Fastlane::AppMuster::Client do
  let(:declare_url) { "#{SpecWorld::API}/api/v1/builds" }
  let(:retries) { [] }
  let(:client) do
    described_class.new(api_url: "#{SpecWorld::API}/", token: SpecWorld::TOKEN, sleeper: ->(seconds) { @waits << seconds },
                        on_retry: ->(what, error, wait) { retries << [what, error.code, wait] })
  end

  describe '.backoff' do
    it 'waits 1, 2, 4, 8 seconds, at most 30, unless Retry-After asks for something else (at most a minute)' do
      expect((1..6).map { |attempt| described_class.backoff(attempt) }).to eq([1, 2, 4, 8, 16, 30])
      expect(described_class.backoff(1, '7')).to eq(7.0)
      expect(described_class.backoff(1, '0')).to eq(0.0)
      expect(described_class.backoff(1, '3600')).to eq(60)
      now = Time.utc(2026, 12, 11, 10)
      expect(described_class.backoff(1, (now + 12).httpdate, now)).to eq(12.0)
      expect(described_class.backoff(3, (now - 5).httpdate, now)).to eq(4)
      expect(described_class.backoff(2, 'soon')).to eq(2)
      expect(described_class.backoff(2, '')).to eq(2)
    end
  end

  it 'sends the token and JSON to App Muster, and answers what came back' do
    stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload')))
    answer = client.declare(platform: 'android', size: 12)
    expect(answer.error).to be_nil
    expect(answer.data['id']).to eq('bld-1')
    expect(a_request(:post, declare_url).with(body: { platform: 'android', size: 12 }.to_json, headers: {
                                                'Authorization' => "Bearer #{SpecWorld::TOKEN}", 'Content-Type' => 'application/json', 'Accept' => 'application/json'
                                              })).to have_been_made.once
  end

  it 'escapes the build id in complete and status' do
    stub_request(:post, "#{SpecWorld::API}/api/v1/builds/bld%2F1/complete").to_return(json(200, build_record('bld/1', 'held')))
    stub_request(:get, "#{SpecWorld::API}/api/v1/builds/bld%2F1").to_return(json(200, build_record('bld/1', 'held')))
    expect(client.complete('bld/1').data['state']).to eq('held')
    expect(client.status('bld/1').data['state']).to eq('held')
  end

  it 'tries again on 429 as Retry-After asks, and on 5xx and no answer with backoff, then answers' do
    stub_request(:post, declare_url)
      .to_return(api_error(429, 'rate-limited', 'Slow down.').merge(headers: { 'Content-Type' => 'application/json', 'Retry-After' => '3' }))
      .then.to_return(api_error(503, 'try-again'))
      .then.to_raise(Errno::ECONNRESET)
      .then.to_timeout
      .then.to_return(json(201, build_record('bld-1', 'awaiting-upload')))
    answer = client.declare(platform: 'ios', size: 1)
    expect(answer.data['id']).to eq('bld-1')
    expect(@waits).to eq([3.0, 2, 4, 8])
    expect(retries.map { |what, code, _| [what, code] }).to eq([%w[declare rate-limited], %w[declare try-again], %w[declare network], %w[declare network]])
  end

  it 'gives up after five tries with the last error' do
    stub_request(:post, declare_url).to_return(api_error(502, 'bad-gateway'))
    answer = client.declare(platform: 'ios', size: 1)
    expect([answer.data, answer.error.status, answer.error.code]).to eq([nil, 502, 'bad-gateway'])
    expect(a_request(:post, declare_url)).to have_been_made.times(5)
    expect(@waits).to eq([1, 2, 4, 8])
  end

  it "doesn't try again what another try can't change: 4xx, and a server without uploads" do
    refusals = { 400 => 'bad-request', 401 => 'token-revoked', 403 => 'workspace-suspended', 404 => 'not-found', 409 => 'build-taken', 413 => 'too-large', 422 => 'identity-mismatch' }
    refusals.merge(503 => 'not-set-up').each do |status, code|
      WebMock.reset!
      stub_request(:post, declare_url).to_return(api_error(status, code))
      answer = client.declare(platform: 'ios', size: 1)
      expect([answer.error.status, answer.error.code]).to eq([status, code])
      expect(a_request(:post, declare_url)).to have_been_made.once
    end
    expect(@waits).to be_empty
  end

  it 'reads what refused a call: the API, S3, a proxy, an answer that is not JSON' do
    stub_request(:post, declare_url).to_return(api_error(422, 'identity-mismatch', 'The build is 290.', 'field' => 'build', 'declared' => '291', 'found' => '290'))
    error = client.declare(platform: 'ios', size: 1).error
    expect(error.to_h).to eq(code: 'identity-mismatch', message: 'The build is 290.', field: 'build', declared: '291', found: '290')

    stub_request(:post, declare_url).to_return(status: 403, body: '<?xml version="1.0"?><Error><Code>SignatureDoesNotMatch</Code><Message>The signature is wrong.</Message></Error>')
    expect(client.declare(platform: 'ios', size: 1).error.to_h).to eq(code: 'SignatureDoesNotMatch', message: 'The signature is wrong.')

    stub_request(:post, declare_url).to_return(status: 404, body: '<html>Not here</html>')
    expect(client.declare(platform: 'ios', size: 1).error.to_h).to eq(code: 'bad-answer', message: '404')

    stub_request(:post, declare_url).to_return(status: 201, body: 'created')
    error = client.declare(platform: 'ios', size: 1).error
    expect([error.status, error.code]).to eq([201, 'bad-answer'])
  end

  it 'names the server it could not reach' do
    stub_request(:post, declare_url).to_raise(SocketError.new('getaddrinfo: nodename nor servname provided'))
    error = described_class.new(api_url: SpecWorld::API, token: SpecWorld::TOKEN, sleeper: ->(_) {}, attempts: 1).declare(platform: 'ios', size: 1).error
    expect(error.to_h).to eq(code: 'network', message: "Couldn't reach https://app.appmuster.test: getaddrinfo: nodename nor servname provided")
  end

  describe '#send_part' do
    let(:path) { file('Big.ipa', 'part one|part two|end') }
    let(:part_url) { "#{SpecWorld::API}/api/v1/builds/bld%2F1/parts/2" }
    let(:sent) { json(200, 'part' => 2, 'sha256' => Digest::SHA256.hexdigest('part two|'), 'size' => 9, 'count' => 3, 'done' => [1, 2]) }

    def parts_sent
      requests(:put).map { |request| [request.body, request.headers['Content-Length'], request.headers['Authorization']] }
    end

    it "streams that part's bytes of the file with its length and the token, and answers what App Muster has" do
      stub_request(:put, part_url).to_return(sent)
      answer = client.send_part('bld/1', 2, path, 9, 9)
      expect(answer.data['done']).to eq([1, 2])
      expect(a_request(:put, part_url).with(body: 'part two|', headers: {
                                              'Authorization' => "Bearer #{SpecWorld::TOKEN}", 'Content-Type' => 'application/octet-stream', 'Content-Length' => '9', 'Accept' => 'application/json'
                                            })).to have_been_made.once
    end

    it 'sends the same bytes again on 429 as Retry-After asks, and on 5xx and no answer with backoff' do
      stub_request(:put, part_url)
        .to_return(api_error(429, 'try-again').merge(headers: { 'Retry-After' => '3' }))
        .then.to_return(api_error(503, 'try-again'))
        .then.to_raise(Errno::ECONNRESET)
        .then.to_timeout
        .then.to_return(sent)
      expect(client.send_part('bld/1', 2, path, 9, 9).data['part']).to eq(2)
      expect(parts_sent).to eq([['part two|', '9', "Bearer #{SpecWorld::TOKEN}"]] * 5)
      expect(@waits).to eq([3.0, 2, 4, 8])
      expect(retries.map(&:first).uniq).to eq(['part 2'])
    end

    it 'sends a part again when its answer was cut off: it may or may not have landed' do
      stub_request(:put, part_url).to_return(status: 200, body: '{"part": 2, "sha').then.to_return(sent)
      expect(client.send_part('bld/1', 2, path, 9, 9).error).to be_nil
      expect(parts_sent.map(&:first)).to eq(['part two|'] * 2)
      expect(@waits).to eq([1])
    end

    it "stops at what another try can't change" do
      { 401 => 'token-revoked', 403 => 'not-your-upload', 404 => 'not-found', 410 => 'upload-expired', 413 => 'part-too-large', 422 => 'part-mismatch' }.each do |status, code|
        WebMock.reset!
        stub_request(:put, part_url).to_return(api_error(status, code))
        error = client.send_part('bld/1', 2, path, 9, 9).error
        expect([error.status, error.code]).to eq([status, code])
        expect(a_request(:put, part_url)).to have_been_made.once
      end
      expect(@waits).to be_empty
    end

    it 'gives up after five tries with the last error' do
      stub_request(:put, part_url).to_return(status: 502, body: '<html>Bad gateway</html>')
      expect(client.send_part('bld/1', 2, path, 9, 9).error.to_h).to eq(code: 'bad-answer', message: '502')
      expect(a_request(:put, part_url)).to have_been_made.times(5)
    end
  end

  describe 'a CI run’s credential' do
    let(:renewals) { [] }
    let(:renewing) do
      renew = lambda do
        renewals << :renewed
        SpecWorld::OTHER_TOKEN
      end
      described_class.new(api_url: SpecWorld::API, token: SpecWorld::TOKEN, sleeper: ->(seconds) { @waits << seconds }, renew: renew)
    end

    it 'exchanges the CI’s token without an upload token' do
      stub_request(:post, SpecWorld::EXCHANGE).to_return(json(200, 'token' => SpecWorld::OTHER_TOKEN, 'repository' => 'harbor-labs/fleet'))
      answer = described_class.new(api_url: SpecWorld::API, token: nil, sleeper: ->(_) {}).exchange('ci-run-jwt')
      expect(answer.data['token']).to eq(SpecWorld::OTHER_TOKEN)
      expect(a_request(:post, SpecWorld::EXCHANGE).with(body: { token: 'ci-run-jwt' }.to_json)).to have_been_made.once
      expect(a_request(:post, SpecWorld::EXCHANGE).with { |request| request.headers.key?('Authorization') }).not_to have_been_made
    end

    it 'is exchanged again once when it expires, and the call goes on with the new one' do
      stub_request(:post, declare_url).to_return(api_error(401, 'token-expired')).then.to_return(json(201, build_record('bld-1', 'awaiting-upload')))
      expect(renewing.declare(platform: 'ios', size: 1).data['id']).to eq('bld-1')
      expect(requests(:post).map { |request| request.headers['Authorization'] }).to eq(["Bearer #{SpecWorld::TOKEN}", "Bearer #{SpecWorld::OTHER_TOKEN}"])

      # Once: a credential that expires again fails the call.
      stub_request(:post, "#{declare_url}/bld-1/complete").to_return(api_error(401, 'token-expired'))
      expect(renewing.complete('bld-1').error.code).to eq('token-expired')
      expect(renewals.length).to eq(1)
      expect(@waits).to be_empty
    end

    it 'sends a part again with the new credential' do
      path = file('Big.ipa', 'part one|part two|end')
      part_url = "#{SpecWorld::API}/api/v1/builds/bld-1/parts/1"
      stub_request(:put, part_url).to_return(api_error(401, 'token-expired')).then.to_return(json(200, 'part' => 1, 'sha256' => '0' * 64, 'size' => 9, 'count' => 3, 'done' => [1]))
      expect(renewing.send_part('bld-1', 1, path, 0, 9).error).to be_nil
      expect(requests(:put).map { |request| [request.body, request.headers['Authorization']] }).to eq([['part one|', "Bearer #{SpecWorld::TOKEN}"], ['part one|', "Bearer #{SpecWorld::OTHER_TOKEN}"]])
    end

    it 'is not exchanged on another refusal, nor without a way to renew, nor when the exchange gives none' do
      stub_request(:post, declare_url).to_return(api_error(401, 'token-revoked'))
      expect(renewing.declare(platform: 'ios', size: 1).error.code).to eq('token-revoked')
      expect(renewals).to be_empty
      stub_request(:post, declare_url).to_return(api_error(401, 'token-expired'))
      expect(client.declare(platform: 'ios', size: 1).error.code).to eq('token-expired')
      gone = described_class.new(api_url: SpecWorld::API, token: SpecWorld::TOKEN, sleeper: ->(_) {}, renew: -> {})
      expect(gone.declare(platform: 'ios', size: 1).error.code).to eq('token-expired')
      expect(a_request(:post, declare_url)).to have_been_made.times(3)
    end
  end

  describe '#put' do
    let(:path) { file('harbor.aab', 'AAB bytes, streamed') }
    let(:upload) { upload_of('bld-1', 'c2lnbmVk') }

    it 'streams the file with the signed headers and its length, and never the token' do
      stub_request(:put, upload['url']).to_return(status: 200)
      expect(client.put(upload, path, File.size(path))).to eq(ok: true, existed: false)
      expect(a_request(:put, upload['url']).with(body: 'AAB bytes, streamed', headers: {
                                                   'If-None-Match' => '*', 'Content-MD5' => 'c2lnbmVk', 'Content-Length' => '19', 'Content-Type' => 'application/octet-stream'
                                                 })).to have_been_made.once
      expect(a_request(:put, upload['url']).with { |request| request.headers.key?('Authorization') }).not_to have_been_made
    end

    it 'takes 412 as the file already there, and answers anything else as an error, once' do
      stub_request(:put, upload['url']).to_return(status: 412)
      expect(client.put(upload, path, File.size(path))).to eq(ok: true, existed: true)
      stub_request(:put, upload['url']).to_return(status: 403, body: '<Error><Code>AccessDenied</Code></Error>')
      put = client.put(upload, path, File.size(path))
      expect([put[:ok], put[:error].code, put[:error].message]).to eq([false, 'AccessDenied', 'AccessDenied'])
      stub_request(:put, upload['url']).to_raise(Errno::EPIPE)
      expect(client.put(upload, path, File.size(path))[:error].code).to eq('network')
      expect(@waits).to be_empty
    end
  end
end
