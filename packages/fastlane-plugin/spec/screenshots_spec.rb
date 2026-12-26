require 'fileutils'

RSpec::Matchers.define_negated_matcher(:not_include, :include)

SCREENSHOTS_COMPLETE = %r{\A#{Regexp.escape(SpecWorld::API)}/api/v1/screenshots/[^/]+/complete\z}

describe 'app_muster_upload(screenshots:)' do
  let(:declare_url) { "#{SpecWorld::API}/api/v1/screenshots" }
  let(:complete_url) { SCREENSHOTS_COMPLETE }
  let(:options) { "api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}', app_identifier: 'com.example.harbor'" }

  # A folder as fastlane snapshot writes it, in the test's folder.
  def folder
    root = File.join(@dir, 'screenshots')
    {
      'en-US/iPhone 16 Pro Max-02Plan.png' => 'plan',
      'en-US/iPhone 16 Pro Max-01Home.png' => 'home',
      'nl-NL/iPhone 16 Pro Max-01Home.png' => 'dutch',
      'en-US/iPad Pro 13-inch (M4)-01Home.jpg' => 'ipad',
      'screenshots.html' => '<html></html>'
    }.each do |path, bytes|
      FileUtils.mkdir_p(File.dirname(File.join(root, path)))
      File.binwrite(File.join(root, path), bytes)
    end
    root
  end

  def set_record(state, files, extra = {})
    { 'id' => 'shu-1', 'state' => state, 'platform' => 'ios', 'bundleId' => 'com.example.harbor', 'brand' => 'Harbor', 'locale' => 'en-US', 'files' => files, 'createdAt' => '2026-12-11T10:00:00.000Z', 'expiresAt' => '2026-12-12T10:00:00.000Z' }.merge(extra)
  end

  # App Muster as the tests want it: another language left out, the rest taken, iPad and iPhone counted on complete.
  def accept_everything
    stub_request(:post, declare_url).to_return do |request|
      files = JSON.parse(request.body)['files'].each_with_index.map do |file, index|
        file['path'].start_with?('nl-NL/') ? { 'path' => file['path'], 'skipped' => 'other-language' } : { 'path' => file['path'], 'upload' => upload_of("shu-1/#{index}") }
      end
      json(201, set_record('awaiting-upload', files))
    end
    stub_request(:put, SpecWorld::R2_PUT).to_return(status: 200)
    stub_request(:post, complete_url).to_return(json(200, set_record('done', [{ 'path' => 'nl-NL/iPhone 16 Pro Max-01Home.png', 'skipped' => 'other-language' }], 'counts' => { 'ipad' => 1, 'iphone' => 2 }, 'url' => "#{SpecWorld::API}/onboarding/harbor/review?step=2")))
  end

  def declared
    requests(:post, '/api/v1/screenshots').map { |request| JSON.parse(request.body) }
  end

  it 'declares every image by its path in code-point order, PUTs the ones App Muster takes, and completes' do
    accept_everything
    root = folder
    set = run_lane("app_muster_upload(#{options}, screenshots: #{root.inspect})", platform: :ios)
    paths = ['en-US/iPad Pro 13-inch (M4)-01Home.jpg', 'en-US/iPhone 16 Pro Max-01Home.png', 'en-US/iPhone 16 Pro Max-02Plan.png', 'nl-NL/iPhone 16 Pro Max-01Home.png']
    expect(declared).to eq([{ 'platform' => 'ios', 'bundleId' => 'com.example.harbor', 'files' => paths.map { |path| { 'path' => path, 'size' => File.size(File.join(root, path)), 'md5' => Digest::MD5.file(File.join(root, path)).hexdigest } } }])
    expect(requests(:put).map(&:body)).to eq(%w[ipad home plan])
    expect(requests(:put).map { |put| put.headers.keys.map(&:downcase) }).to all(not_include('authorization'))
    expect(a_request(:post, complete_url).with(headers: { 'Authorization' => "Bearer #{SpecWorld::TOKEN}" })).to have_been_made.once
    expect(set['counts']).to eq('ipad' => 1, 'iphone' => 2)
    expect(lane_context[:APP_MUSTER_SCREENSHOTS_URL]).to eq("#{SpecWorld::API}/onboarding/harbor/review?step=2")
  end

  it 'says how many it took as captures and as finished, the languages it took besides, and what it left out' do
    accept_everything
    files = [{ 'path' => 'de-DE/a.png', 'size' => 'iphone', 'locale' => 'de-DE' }, { 'path' => 'fr-FR/a.png', 'skipped' => 'other-language' }]
    stub_request(:post, complete_url).to_return(json(200, set_record('done', files, 'counts' => { 'iphone' => 1 }, 'captures' => 1, 'finished' => 2)))
    said = []
    allow(Fastlane::UI).to receive(:message) { |text| said << text }
    run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})")
    expect(said).to include(/1 capture\b.*2 finished.*_framed/, /1 de-DE/, /1 other-language/)
  end

  it 'sends no platform outside a platform block, and takes the folder from the environment' do
    accept_everything
    ENV['APP_MUSTER_SCREENSHOTS'] = folder
    run_lane("app_muster_upload(#{options})")
    expect(declared.first).not_to have_key('platform')
  end

  it 'fails before any call for a missing folder, no app, wait: false, or a folder with no images' do
    expect { run_lane("app_muster_upload(#{options}, screenshots: '#{@dir}/gone')") }.to raise_error(FastlaneCore::Interface::FastlaneError, %r{/gone isn't a folder})
    root = folder
    expect { run_lane("app_muster_upload(api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}', screenshots: #{root.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /Name the app the screenshots are for/)
    expect { run_lane("app_muster_upload(#{options}, screenshots: #{root.inspect}, wait: false)") }.to raise_error(FastlaneCore::Interface::FastlaneError, /wait is for builds/)
    expect { run_lane("app_muster_upload(#{options}, screenshots: #{root.inspect}, file: #{file('harbor.aab').inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /screenshots.*file|file.*screenshots/)
    FileUtils.mkdir_p(File.join(@dir, 'empty/en-US'))
    expect { run_lane("app_muster_upload(#{options}, screenshots: '#{@dir}/empty')") }
      .to raise_error(FastlaneCore::Interface::FastlaneError, "empty: no-screenshots\n  There are no PNG or JPEG files in #{@dir}/empty.\n  Fix: #{Fastlane::AppMuster::Errors.fix('no-screenshots')}")
    expect(a_request(:any, /.*/)).not_to have_been_made
  end

  it 'tries a PUT again on its URL, takes 412 as landed, and fails the lane after three tries' do
    accept_everything
    stub_request(:put, SpecWorld::R2_PUT).to_return(status: 500).then.to_raise(Errno::ECONNRESET).then.to_return(status: 412).then.to_return(status: 200)
    run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})")
    expect(@waits).to eq([1, 2])
    expect(requests(:put).map { |put| put.uri.path }.uniq.length).to eq(3)
    expect(declared.length).to eq(1)

    SpecWorld::REQUESTS.clear
    stub_request(:put, SpecWorld::R2_PUT).to_return(status: 503, body: '<Error><Code>SlowDown</Code><Message>Reduce your rate.</Message></Error>')
    expect { run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /screenshots: SlowDown\n  Reduce your rate\./)
    expect(requests(:put).length).to eq(3)
    expect(requests(:post, '/api/v1/screenshots/shu-1/complete')).to be_empty
  end

  it 'tries App Muster again on 429 and 5xx, and fails the lane on a refusal with its fix' do
    accept_everything
    stub_request(:post, declare_url).to_return(api_error(429, 'rate-limited').merge(headers: { 'Retry-After' => '5' }))
                                    .then.to_return(api_error(500, 'try-again')).then.to_return(api_error(401, 'token-revoked', 'The token was revoked.'))
    expect { run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})") }
      .to raise_error(FastlaneCore::Interface::FastlaneError, "screenshots: token-revoked\n  The token was revoked.\n  Fix: #{Fastlane::AppMuster::Errors.fix('token-revoked')}")
    expect(@waits).to eq([5.0, 2])

    [[403, 'workspace-suspended'], [409, 'unknown-app'], [413, 'image-too-large']].each do |status, code|
      stub_request(:post, declare_url).to_return(api_error(status, code))
      expect { run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /\Ascreenshots: #{code}\n/)
    end
  end

  it 'fails the lane when complete refuses the set' do
    accept_everything
    stub_request(:post, complete_url).to_return(api_error(422, 'wrong-size', 'en-US/iPhone 16 Pro Max-02Plan.png is 1080 × 1920.'))
    expect { run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /screenshots: wrong-size\n  en-US.*02Plan\.png is 1080 × 1920\./)
    stub_request(:post, complete_url).to_return(api_error(422, 'none-taken', 'None of the screenshots was taken. 3 other-language: what it means.'))
    expect { run_lane("app_muster_upload(#{options}, screenshots: #{folder.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, "screenshots: none-taken\n  None of the screenshots was taken. 3 other-language: what it means.\n  Fix: #{Fastlane::AppMuster::Errors.fix('none-taken')}")
    expect(lane_context[:APP_MUSTER_SCREENSHOTS_URL]).to be_nil
  end
end
