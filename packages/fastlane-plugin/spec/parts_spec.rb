describe 'A build over 64 MiB, sent in parts' do
  # 70 MiB: two parts of 32 MiB and what is left, each part's bytes its own. Made once.
  before(:context) do
    @part_size = 32 * 1024 * 1024
    @slices = [@part_size, @part_size, 6 * 1024 * 1024].each_with_index.map { |length, i| Random.new(i).bytes(length) }
    @big_dir = Dir.mktmpdir('app-muster-parts')
    @big = File.join(@big_dir, 'Big.ipa')
    File.open(@big, 'wb') { |io| @slices.each { |slice| io.write(slice) } }
  end

  after(:context) { FileUtils.remove_entry(@big_dir) }

  let(:declare_url) { "#{SpecWorld::API}/api/v1/builds" }
  let(:options) { "api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}'" }
  let(:sha256) { @slices.map { |slice| Digest::SHA256.hexdigest(slice) } }

  def part_url(part)
    "#{SpecWorld::API}/api/v1/builds/bld-1/parts/#{part}"
  end

  def part_path(part)
    URI(part_url(part)).path
  end

  # App Muster taking the build in parts: the declare answers the session with the parts it has, each part answers
  # what is in, complete holds the build.
  def take_parts(done: [])
    have = done.dup
    stub_request(:post, declare_url).to_return { json(201, build_record('bld-1', 'awaiting-upload', 'platform' => 'ios', 'parts' => { 'size' => @part_size, 'count' => 3, 'done' => have.sort })) }
    stub_request(:put, SpecWorld::PART).to_return do |request|
      part = request.uri.path.split('/').last.to_i
      have |= [part]
      json(200, 'part' => part, 'sha256' => Digest::SHA256.hexdigest(request.body), 'size' => @part_size, 'count' => 3, 'done' => have.sort)
    end
    stub_request(:post, SpecWorld::COMPLETE).to_return(json(200, build_record('bld-1', 'held', 'platform' => 'ios')))
  end

  def parts_sent
    requests(:put).map { |request| request.uri.path.split('/').last.to_i }
  end

  def declares
    requests(:post, '/api/v1/builds').length
  end

  def upload(extra = '')
    run_lane("app_muster_upload(#{options}, file: #{@big.inspect}#{extra})")
  end

  it "declares each part's SHA-256 with the file, sends every part with its length and the token, then completes" do
    take_parts
    upload(", build_number: '290'")
    declared = JSON.parse(requests(:post, '/api/v1/builds').first.body)
    expect(declared).to eq('platform' => 'ios', 'size' => @slices.sum(&:bytesize), 'md5' => Digest::MD5.hexdigest(@slices.join), 'build' => '290', 'parts' => { 'size' => 33_554_432, 'sha256' => sha256 })
    sent = requests(:put)
    expect(sent.map { |put| [put.uri.host, put.uri.path] }).to eq([1, 2, 3].map { |part| [URI(SpecWorld::API).host, part_path(part)] })
    sent.each_with_index do |put, i|
      expect(put.body == @slices[i]).to be(true)
      expect(put.headers).to include('Content-Length' => @slices[i].bytesize.to_s, 'Content-Type' => 'application/octet-stream', 'Authorization' => "Bearer #{SpecWorld::TOKEN}")
    end
    expect(a_request(:post, "#{declare_url}/bld-1/complete")).to have_been_made.once
    expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(['bld-1'])
  end

  it "sends only the parts App Muster doesn't have: a rerun goes on where the last one stopped" do
    take_parts(done: [1, 3])
    upload
    expect(parts_sent).to eq([2])
    expect(a_request(:post, SpecWorld::COMPLETE)).to have_been_made.once
  end

  it 'completes with wait: false too: nobody else puts the parts together' do
    take_parts
    builds = upload(', wait: false')
    expect(a_request(:post, SpecWorld::COMPLETE)).to have_been_made.once
    expect(builds.map { |build| build['state'] }).to eq(['held'])
  end

  {
    'the connection lost' => ->(stub) { stub.to_raise(Errno::ECONNRESET) },
    'no answer' => lambda(&:to_timeout),
    '429 with Retry-After' => ->(stub) { stub.to_return(api_error(429, 'try-again').merge(headers: { 'Retry-After' => '7' })) },
    '503' => ->(stub) { stub.to_return(api_error(503, 'try-again')) },
    'an answer cut off' => ->(stub) { stub.to_return(status: 200, body: '{"part": 1, "sha') }
  }.each do |fault, inject|
    it "sends a part again after #{fault}" do
      take_parts
      instance_exec(stub_request(:put, part_url(1)), &inject).then.to_return(json(200, 'part' => 1, 'sha256' => sha256[0], 'size' => @part_size, 'count' => 3, 'done' => [1]))
      upload
      expect(parts_sent).to eq([1, 1, 2, 3])
      expect(requests(:put).first(2).map { |put| put.body == @slices[0] }).to eq([true, true])
      expect(@waits).to eq([fault == '429 with Retry-After' ? 7.0 : 1])
      expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(['bld-1'])
    end
  end

  { 401 => 'token-revoked', 403 => 'app-not-allowed', 404 => 'not-found', 422 => 'part-mismatch' }.each do |status, code|
    it "stops at #{status} #{code} on a part, without completing" do
      take_parts
      stub_request(:put, part_url(2)).to_return(api_error(status, code))
      expect { upload }.to raise_error(FastlaneCore::Interface::FastlaneError, /\ABig\.ipa: #{code}\n/)
      expect(parts_sent).to eq([1, 2])
      expect(declares).to eq(1)
      expect(a_request(:post, SpecWorld::COMPLETE)).not_to have_been_made
    end
  end

  it 'declares again when another token or run took the session, and finishes in its own' do
    take_parts
    stub_request(:put, part_url(1)).to_return(api_error(403, 'not-your-upload')).then.to_return(json(200, 'part' => 1, 'sha256' => sha256[0], 'size' => @part_size, 'count' => 3, 'done' => [1]))
    upload
    expect(declares).to eq(2)
    expect(parts_sent).to eq([1, 1, 2, 3])
    expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(['bld-1'])
  end

  it 'declares again when complete finds parts missing or the upload ran out of time, and gives up after three' do
    take_parts
    stub_request(:post, SpecWorld::COMPLETE).to_return(api_error(422, 'parts-missing')).then.to_return(json(200, build_record('bld-1', 'held', 'platform' => 'ios')))
    upload
    expect(declares).to eq(2)
    expect(a_request(:post, SpecWorld::COMPLETE)).to have_been_made.twice

    SpecWorld::REQUESTS.clear
    stub_request(:post, SpecWorld::COMPLETE).to_return(api_error(410, 'upload-expired'))
    expect { upload }.to raise_error(FastlaneCore::Interface::FastlaneError, /\ABig\.ipa: upload-expired\n/)
    expect(declares).to eq(3)
  end

  it 'sends the file in one PUT when App Muster answers an upload URL (a server without parts)' do
    stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
    stub_request(:put, SpecWorld::R2_PUT).to_return(status: 200)
    stub_request(:post, SpecWorld::COMPLETE).to_return(json(200, build_record('bld-1', 'held')))
    upload
    put = requests(:put).first
    expect([requests(:put).length, put.uri.host, put.headers['Content-Length']]).to eq([1, URI(SpecWorld::R2).host, @slices.sum(&:bytesize).to_s])
  end

  it 'refuses a build over 16 GiB before any call' do
    huge = file('Huge.ipa')
    File.truncate(huge, (16 * (1024**3)) + 1)
    expect { run_lane("app_muster_upload(#{options}, file: #{huge.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /\AHuge\.ipa: too-large\n/)
    expect(a_request(:any, /.*/)).not_to have_been_made
  end
end

describe Fastlane::AppMuster::Uploader do
  it 'hashes the file and each part in one pass, the last part what is left and no empty one after a whole part' do
    sha256 = ->(parts) { parts.map { |part| Digest::SHA256.hexdigest(part) } }
    expect(described_class.digests_of(file('Odd.ipa', 'abcdefghij'), 4)).to eq(md5: Digest::MD5.hexdigest('abcdefghij'), sha256: sha256.call(%w[abcd efgh ij]))
    even = file('Even.ipa', 'abcdefgh')
    expect(described_class.digests_of(even, 4)).to eq(md5: Digest::MD5.hexdigest('abcdefgh'), sha256: sha256.call(%w[abcd efgh]))
    expect(described_class.digests_of(even)).to eq(md5: Digest::MD5.hexdigest('abcdefgh'), sha256: [])
  end
end
