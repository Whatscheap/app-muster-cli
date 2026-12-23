describe Fastlane::Actions::AppMusterUploadAction do
  let(:declare_url) { "#{SpecWorld::API}/api/v1/builds" }
  let(:complete_url) { SpecWorld::COMPLETE }
  let(:options) { "api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}'" }

  # App Muster as the tests want it: each declare gets the next id and an upload URL, PUTs land, complete holds.
  def accept_everything(identities = {})
    ids = Hash.new { |hash, md5| hash[md5] = "bld-#{hash.length + 1}" }
    stub_request(:post, declare_url).to_return do |request|
      body = JSON.parse(request.body)
      id = ids[body['md5']]
      json(201, build_record(id, 'awaiting-upload', 'platform' => body['platform'], 'size' => body['size'], 'upload' => upload_of(id)))
    end
    stub_request(:put, SpecWorld::R2_PUT).to_return(status: 200)
    stub_request(:post, complete_url).to_return do |request|
      id = request.uri.path.split('/')[-2]
      json(200, build_record(id, 'held', 'identity' => identities[id], 'url' => "#{SpecWorld::API}/apps/#{id}").compact)
    end
  end

  def declared_bodies
    requests(:post, '/api/v1/builds').map { |request| JSON.parse(request.body) }
  end

  def puts_made
    requests(:put)
  end

  describe 'which files' do
    before { accept_everything }

    it 'uploads every AAB flavour the last gradle call built, one after another' do
      aabs = %w[harbor.aab harbor-pro.aab lumen.aab].map { |name| file(name) }
      run_lane(<<~LANE)
        lane_context[SharedValues::GRADLE_ALL_AAB_OUTPUT_PATHS] = #{aabs.inspect}
        lane_context[SharedValues::GRADLE_AAB_OUTPUT_PATH] = #{aabs.last.inspect}
        app_muster_upload(#{options})
      LANE
      expect(declared_bodies.map { |body| [body['platform'], body['size'], body['md5']] }).to eq(aabs.map { |aab| ['android', File.size(aab), Digest::MD5.file(aab).hexdigest] })
      expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(%w[bld-1 bld-2 bld-3])
      expect(lane_context[:APP_MUSTER_BUILD_URLS]).to eq(%w[bld-1 bld-2 bld-3].map { |id| "#{SpecWorld::API}/apps/#{id}" })
    end

    it 'falls back to the one AAB gradle names, then to the IPA gym made' do
      aab = file('harbor.aab')
      run_lane("lane_context[SharedValues::GRADLE_AAB_OUTPUT_PATH] = #{aab.inspect}\napp_muster_upload(#{options})")
      ipa = file('Harbor.ipa', 'IPA bytes')
      run_lane("lane_context[SharedValues::GRADLE_AAB_OUTPUT_PATH] = nil\nlane_context[SharedValues::IPA_OUTPUT_PATH] = #{ipa.inspect}\napp_muster_upload(#{options})")
      expect(declared_bodies.map { |body| body['platform'] }).to eq(%w[android ios])
    end

    it 'takes what the platform block built when a lane made both' do
      aab = file('harbor.aab')
      ipa = file('Harbor.ipa', 'IPA bytes')
      built = "lane_context[SharedValues::GRADLE_ALL_AAB_OUTPUT_PATHS] = [#{aab.inspect}]\nlane_context[SharedValues::IPA_OUTPUT_PATH] = #{ipa.inspect}\n"
      run_lane("#{built}app_muster_upload(#{options})", platform: :ios)
      run_lane("#{built}app_muster_upload(#{options})", platform: :android)
      run_lane("#{built}app_muster_upload(#{options})")
      expect(declared_bodies.map { |body| body['platform'] }).to eq(%w[ios android android])
    end

    it 'uploads the files named instead, from the options or the environment' do
      aab = file('harbor.aab')
      ipa = file('Harbor.ipa', 'IPA bytes')
      run_lane("lane_context[SharedValues::IPA_OUTPUT_PATH] = '/nowhere.ipa'\napp_muster_upload(#{options}, files: [#{aab.inspect}, #{ipa.inspect}])")
      run_lane("app_muster_upload(#{options}, file: #{aab.inspect})")
      ENV['APP_MUSTER_FILES'] = "#{ipa},#{aab}"
      run_lane("app_muster_upload(#{options})")
      expect(declared_bodies.map { |body| body['platform'] }).to eq(%w[android ios android ios android])
    end

    it 'fails before any call when there is nothing to upload, a file is missing, or it is not an IPA or AAB' do
      expect { run_lane("app_muster_upload(#{options})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /No build to upload/)
      aab = file('harbor.aab')
      expect { run_lane("app_muster_upload(#{options}, files: [#{aab.inspect}, '#{@dir}/gone.aab'])") }.to raise_error(FastlaneCore::Interface::FastlaneError, /gone\.aab isn't there/)
      apk = file('harbor.apk')
      expect { run_lane("app_muster_upload(#{options}, files: [#{aab.inspect}, #{apk.inspect}])") }.to raise_error(FastlaneCore::Interface::FastlaneError, /harbor\.apk isn't an \.ipa or \.aab/)
      expect { run_lane("app_muster_upload(#{options}, file: #{aab.inspect}, files: [#{aab.inspect}])") }.to raise_error(FastlaneCore::Interface::FastlaneError, /file.*files/)
      expect(a_request(:any, /.*/)).not_to have_been_made
    end
  end

  describe 'the identity the lane gives' do
    before { accept_everything }

    it 'declares the bundle ID, version and build number with the file' do
      ipa = file('Harbor.ipa', 'IPA bytes')
      run_lane("app_muster_upload(#{options}, file: #{ipa.inspect}, app_identifier: 'com.example.harbor', version: '3.5.0', build_number: 290)")
      expect(declared_bodies).to eq([{ 'platform' => 'ios', 'size' => 9, 'md5' => Digest::MD5.hexdigest('IPA bytes'), 'bundleId' => 'com.example.harbor', 'version' => '3.5.0', 'build' => '290' }])
    end

    it 'declares the version and build number for every file, and refuses one bundle ID for several' do
      aabs = [file('harbor.aab'), file('harbor-pro.aab')]
      run_lane("app_muster_upload(#{options}, files: #{aabs.inspect}, version: '3.5.0', build_number: '290')")
      expect(declared_bodies.map { |body| body.slice('bundleId', 'version', 'build') }).to eq([{ 'version' => '3.5.0', 'build' => '290' }] * 2)
      expect { run_lane("app_muster_upload(#{options}, files: #{aabs.inspect}, app_identifier: 'com.example.harbor')") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, /app_identifier describes one file/)
      expect(declared_bodies.length).to eq(2)
    end
  end

  describe 'the calls' do
    it 'sends the token to App Muster, the file with only the signed headers to R2, then completes' do
      accept_everything('bld-1' => { 'platform' => 'android', 'bundleId' => 'com.example.harbor', 'version' => '3.5.0', 'build' => '290' })
      aab = file('harbor.aab', 'the AAB, byte for byte')
      builds = run_lane("app_muster_upload(#{options}, file: #{aab.inspect})")
      expect(a_request(:post, declare_url).with(headers: { 'Authorization' => "Bearer #{SpecWorld::TOKEN}" })).to have_been_made.once
      expect(a_request(:post, "#{declare_url}/bld-1/complete").with(headers: { 'Authorization' => "Bearer #{SpecWorld::TOKEN}" })).to have_been_made.once
      put = puts_made.first
      expect(put.body).to eq('the AAB, byte for byte')
      expect(put.headers).to include('Content-Length' => File.size(aab).to_s, 'Content-Md5' => 'bWQ1', 'If-None-Match' => '*')
      expect(put.headers.keys.map(&:downcase)).not_to include('authorization')
      expect(builds.map { |build| [build['id'], build['state'], build['identity']['build']] }).to eq([%w[bld-1 held 290]])
    end

    it 'says which version a release still waits for, and the lane goes on' do
      stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
      stub_request(:put, SpecWorld::R2_PUT).to_return(status: 200)
      stub_request(:post, complete_url).to_return(json(200, build_record('bld-1', 'held', 'waitingRelease' => { 'version' => '3.5.1' })))
      expect(FastlaneCore::UI).to receive(:important).once.with(/3\.5\.1/)
      builds = run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})")
      expect(builds.first).to include('state' => 'held', 'waitingRelease' => { 'version' => '3.5.1' })
      expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(['bld-1'])
    end

    it 'takes the token and address from the environment, as a CI secret gives them' do
      accept_everything
      ENV['APP_MUSTER_UPLOAD_TOKEN'] = SpecWorld::OTHER_TOKEN
      ENV['APP_MUSTER_API_URL'] = SpecWorld::API
      run_lane("app_muster_upload(file: #{file('harbor.aab').inspect})")
      expect(a_request(:post, declare_url).with(headers: { 'Authorization' => "Bearer #{SpecWorld::OTHER_TOKEN}" })).to have_been_made.once
    end

    it 'sends nothing for a missing or mistyped token, and says so with the fix' do
      aab = file('harbor.aab')
      expect { run_lane("app_muster_upload(api_url: '#{SpecWorld::API}', file: #{aab.inspect})") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, /token-missing\n.*APP_MUSTER_UPLOAD_TOKEN.*\n  Fix: Create a token in Integrations › Upload tokens/)
      expect { run_lane("app_muster_upload(api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN[0..-2]}', file: #{aab.inspect})") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, /token-malformed\n  That isn't an App Muster upload token/)
      expect(a_request(:any, /.*/)).not_to have_been_made
    end

    it 'refuses to send the token over plain http, except to this machine' do
      aab = file('harbor.aab')
      expect { run_lane("app_muster_upload(api_url: 'http://app.appmuster.test', api_token: '#{SpecWorld::TOKEN}', file: #{aab.inspect})") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, %r{api_url must start with https://})
      stub_request(:post, 'http://127.0.0.1:8787/api/v1/builds').to_return(json(200, build_record('bld-1', 'held')))
      run_lane("app_muster_upload(api_url: 'http://127.0.0.1:8787', api_token: '#{SpecWorld::TOKEN}', file: #{aab.inspect})")
      expect(a_request(:post, 'http://app.appmuster.test/api/v1/builds')).not_to have_been_made
    end

    it 'uploads nothing for a file App Muster has already (a CI rerun)' do
      stub_request(:post, declare_url).to_return(json(200, build_record('bld-7', 'claimed', 'releaseId' => 'r-3-5-0-abcd1234')))
      builds = run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})")
      expect(builds.first).to include('id' => 'bld-7', 'state' => 'claimed')
      expect(puts_made).to be_empty
      expect(a_request(:post, complete_url)).not_to have_been_made
    end

    it 'with wait: false, uploads and leaves the check to App Muster' do
      accept_everything
      builds = run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect}, wait: false)")
      expect(builds.map { |build| build['state'] }).to eq(['awaiting-upload'])
      expect(builds.first).not_to have_key('upload')
      expect(puts_made.length).to eq(1)
      expect(a_request(:post, complete_url)).not_to have_been_made
      expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(['bld-1'])
    end
  end

  describe 'retries' do
    it 'declares again for a fresh URL when the PUT fails, and takes 412 as the file already there' do
      stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
      stub_request(:put, SpecWorld::R2_PUT).to_return(status: 500).then.to_raise(Errno::ECONNRESET).then.to_return(status: 412)
      stub_request(:post, complete_url).to_return(json(200, build_record('bld-1', 'held')))
      builds = run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})")
      expect(builds.first['state']).to eq('held')
      expect(declared_bodies.length).to eq(3)
      expect(@waits).to eq([1, 2])
    end

    it 'fails the lane when the PUT fails three times' do
      stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
      stub_request(:put, SpecWorld::R2_PUT).to_return(status: 503, body: '<Error><Code>SlowDown</Code><Message>Reduce your rate.</Message></Error>')
      expect { run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, /harbor\.aab: SlowDown\n  Reduce your rate\./)
      expect(puts_made.length).to eq(3)
      expect(a_request(:post, complete_url)).not_to have_been_made
    end

    it 'tries App Muster again on 429 and 5xx, and not on a refusal' do
      stub_request(:post, declare_url).to_return(api_error(429, 'rate-limited').merge(headers: { 'Retry-After' => '5' }))
                                      .then.to_return(api_error(500, 'try-again')).then.to_return(api_error(409, 'build-taken'))
      expect { run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /build-taken/)
      expect(@waits).to eq([5.0, 2])
      expect(declared_bodies.length).to eq(3)
    end
  end

  describe 'refusals' do
    Fastlane::AppMuster::Errors.codes.each_key do |code|
      it "fails the lane on #{code} with App Muster's message and the fix" do
        stub_request(:post, declare_url).to_return(api_error(409, code, "#{code}: what App Muster said."))
        expect { run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})") }
          .to raise_error(FastlaneCore::Interface::FastlaneError, "harbor.aab: #{code}\n  #{code}: what App Muster said.\n  Fix: #{Fastlane::AppMuster::Errors.fix(code)}")
      end
    end

    it 'fails the lane when complete refuses the file, with both values on a mismatch' do
      stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
      stub_request(:put, SpecWorld::R2_PUT).to_return(status: 200)
      stub_request(:post, complete_url).to_return(api_error(422, 'identity-mismatch', 'The build number is 290, not 291.', 'field' => 'build', 'declared' => '291', 'found' => '290'))
      expect { run_lane("app_muster_upload(#{options}, file: #{file('Harbor.ipa').inspect}, build_number: '291')") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, /identity-mismatch\n  The build number is 290, not 291\.\n  Fix: Declare what the build says/)
      expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq([])
    end

    it 'fails the lane for a build that ended rejected or expired, with its reason' do
      stub_request(:post, declare_url).to_return(json(200, build_record('bld-1', 'rejected', 'reason' => { 'code' => 'no-manifest', 'message' => 'No manifest.' })))
                                      .then.to_return(json(200, build_record('bld-2', 'expired')))
      expect { run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /no-manifest\n  No manifest\./)
      expect { run_lane("app_muster_upload(#{options}, file: #{file('harbor.aab').inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /expired\n  The upload is expired\./)
    end

    it 'goes on to the next file after a refused build, keeps what was taken, and fails at the end' do
      accept_everything
      stub_request(:post, declare_url).to_return(json(201, build_record('bld-1', 'awaiting-upload', 'upload' => upload_of('bld-1'))))
                                      .then.to_return(api_error(409, 'not-above-live'))
                                      .then.to_return(json(201, build_record('bld-3', 'awaiting-upload', 'upload' => upload_of('bld-3'))))
      aabs = [file('harbor.aab'), file('harbor-pro.aab'), file('lumen.aab')]
      expect { run_lane("app_muster_upload(#{options}, files: #{aabs.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /\Aharbor-pro\.aab: not-above-live\n/)
      expect(lane_context[:APP_MUSTER_BUILD_IDS]).to eq(%w[bld-1 bld-3])
    end

    it 'stops at a token or server failure: the files left would fail the same way' do
      accept_everything
      stub_request(:post, declare_url).to_return(api_error(401, 'token-revoked', 'The token was revoked.'))
      aabs = [file('harbor.aab'), file('harbor-pro.aab'), file('lumen.aab')]
      expect { run_lane("app_muster_upload(#{options}, files: #{aabs.inspect})") }
        .to raise_error(FastlaneCore::Interface::FastlaneError, "harbor.aab: token-revoked\n  The token was revoked.\n  Fix: #{Fastlane::AppMuster::Errors.fix('token-revoked')}")
      expect(declared_bodies.length).to eq(1)

      SpecWorld::REQUESTS.clear
      stub_request(:post, declare_url).to_return(api_error(502, 'bad-gateway'))
      expect { run_lane("app_muster_upload(#{options}, files: #{aabs.inspect})") }.to raise_error(FastlaneCore::Interface::FastlaneError, /harbor\.aab: bad-gateway/)
      expect(declared_bodies.length).to eq(5)
    end
  end
end
