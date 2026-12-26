require 'fileutils'

describe 'app_muster_icons' do
  let(:options) { "api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}', app_identifier: 'com.example.harbor'" }

  def png(name)
    Fastlane::AppMuster::Client::PNG + name.b
  end

  # App Muster's answer: `images` by their role with the path each goes to, `files` by their path.
  def serve(platform, images, files, badge: nil)
    list = images.map { |path, role| { 'role' => role, 'path' => path, 'size' => 1024, 'download' => "/api/v1/icons/#{role}?bundleId=com.example.harbor&platform=#{platform}" } }
    body = { 'app' => { 'id' => 'harbor', 'name' => 'Harbor', 'platform' => platform, 'bundleId' => 'com.example.harbor' }, 'images' => list, 'files' => files.map { |path, text| { 'path' => path, 'text' => text } } }
    stub_request(:get, "#{SpecWorld::API}/api/v1/icons").with(query: hash_including('bundleId' => 'com.example.harbor')).to_return(json(200, badge ? body.merge('badge' => badge) : body))
    images.each_value { |role| stub_request(:get, "#{SpecWorld::API}/api/v1/icons/#{role}").with(query: hash_including({})).to_return(status: 200, body: png(role), headers: { 'Content-Type' => 'image/png' }) }
  end

  def put(path, bytes)
    File.join(@dir, path).tap do |full|
      FileUtils.mkdir_p(File.dirname(full))
      File.binwrite(full, bytes)
    end
  end

  def read(path)
    File.binread(File.join(@dir, path))
  end

  # Every file of a folder of the project, by its path in it.
  def files_of(folder)
    Dir.glob('**/*', base: File.join(@dir, folder)).select { |path| File.file?(File.join(@dir, folder, path)) }.sort
  end

  def icons(more = '', platform: nil)
    run_lane("app_muster_icons(#{[options, more].reject(&:empty?).join(', ')})", platform: platform)
  end

  describe 'in an Xcode project' do
    let(:set) { 'Runner/Assets.xcassets/AppIcon.appiconset' }
    let(:made) do
      [{ 'filename' => 'AppIcon-1024.png', 'idiom' => 'universal', 'platform' => 'ios', 'size' => '1024x1024' },
       { 'filename' => 'AppIcon-Dark-1024.png', 'idiom' => 'universal', 'platform' => 'ios', 'size' => '1024x1024', 'appearances' => [{ 'appearance' => 'luminosity', 'value' => 'dark' }] }]
    end

    def contents(images, more = {})
      JSON.generate({ 'images' => images, 'info' => { 'author' => 'xcode', 'version' => 1 } }.merge(more))
    end

    def images_of(set)
      JSON.parse(read("#{set}/Contents.json"))['images']
    end

    before do
      serve('ios', { 'AppIcon.appiconset/AppIcon-1024.png' => 'ios', 'AppIcon.appiconset/AppIcon-Dark-1024.png' => 'iosDark' }, { 'AppIcon.appiconset/Contents.json' => contents(made) })
    end

    it 'takes the place of the iOS icon in the set, and leaves a Mac\'s and the rest of the catalog' do
      mac = { 'filename' => 'mac-16.png', 'idiom' => 'mac', 'size' => '16x16', 'scale' => '1x' }
      put("#{set}/Contents.json", contents([{ 'filename' => 'old-60@2x.png', 'idiom' => 'iphone', 'size' => '60x60', 'scale' => '2x' }, mac], 'properties' => { 'pre-rendered' => true }))
      put("#{set}/old-60@2x.png", 'old')
      put("#{set}/mac-16.png", 'mac')
      put("#{set}/notes.txt", 'ours')
      put('Runner/Assets.xcassets/Logo.imageset/Contents.json', '{}')

      changed = icons("project_path: #{@dir.inspect}", platform: :ios)
      expect(images_of(set)).to eq(made + [mac])
      expect(JSON.parse(read("#{set}/Contents.json"))['properties']).to eq('pre-rendered' => true)
      expect(files_of('Runner/Assets.xcassets')).to eq(%w[AppIcon.appiconset/AppIcon-1024.png AppIcon.appiconset/AppIcon-Dark-1024.png AppIcon.appiconset/Contents.json AppIcon.appiconset/mac-16.png AppIcon.appiconset/notes.txt Logo.imageset/Contents.json])
      expect(read("#{set}/AppIcon-Dark-1024.png")).to eq(png('iosDark'))
      expect(changed.map { |path| File.basename(path) }).to contain_exactly('AppIcon-1024.png', 'AppIcon-Dark-1024.png', 'Contents.json', 'old-60@2x.png')
      expect(lane_context[:APP_MUSTER_ICON_FILES]).to eq(changed)
      requests(:get).each { |request| expect(request.headers['Authorization']).to eq("Bearer #{SpecWorld::TOKEN}") }
    end

    it 'changes nothing the second time, however Xcode orders the entries' do
      put("#{set}/Contents.json", contents([]))
      expect(icons("project_path: #{@dir.inspect}")).not_to be_empty
      before = contents(images_of(set).reverse).tap { |text| put("#{set}/Contents.json", text) }
      expect(icons("project_path: #{@dir.inspect}")).to eq([])
      expect(read("#{set}/Contents.json")).to eq(before)
    end

    it 'makes the set in the asset catalog it is given, and writes into a brand\'s own set' do
      put('Harbor/Assets.xcassets/Contents.json', '{}')
      icons("project_path: #{File.join(@dir, 'Harbor/Assets.xcassets/').inspect}")
      expect(images_of('Harbor/Assets.xcassets/AppIcon.appiconset')).to eq(made)
      icons("project_path: #{File.join(@dir, 'Harbor/Assets.xcassets/AppIcon-Pro.appiconset').inspect}")
      expect(files_of('Harbor/Assets.xcassets/AppIcon-Pro.appiconset')).to eq(%w[AppIcon-1024.png AppIcon-Dark-1024.png Contents.json])
    end

    it 'finds the iOS app\'s set beside a Mac app\'s and the pods\'' do
      put("#{set}/Contents.json", contents([]))
      put('macos/Runner/Assets.xcassets/AppIcon.appiconset/Contents.json', contents([{ 'idiom' => 'mac', 'size' => '16x16', 'scale' => '1x' }]))
      put('Pods/Kit/Assets.xcassets/AppIcon.appiconset/Contents.json', contents([]))
      icons("project_path: #{@dir.inspect}")
      expect(images_of(set)).to eq(made)
      expect(files_of('Pods/Kit/Assets.xcassets/AppIcon.appiconset')).to eq(['Contents.json'])
    end

    it 'asks which set when there is none or more than one, and changes neither' do
      expect { icons("project_path: #{@dir.inspect}") }.to raise_error(FastlaneCore::Interface::FastlaneError, /project_path/)
      %w[App Widget].each { |target| put("#{target}/Assets.xcassets/AppIcon.appiconset/Contents.json", contents([])) }
      expect { icons("project_path: #{@dir.inspect}") }.to raise_error(FastlaneCore::Interface::FastlaneError, %r{App/Assets.xcassets/AppIcon.appiconset.*Widget/Assets.xcassets}m)
      expect(files_of('App')).to eq(['Assets.xcassets/AppIcon.appiconset/Contents.json'])
    end

    it 'says when Xcode would build with an Icon Composer icon instead' do
      put("#{set}/Contents.json", contents([]))
      put('Runner/AppIcon.icon/icon.json', '{}')
      expect(Fastlane::UI).to receive(:important).with(%r{Runner/AppIcon\.icon})
      icons("project_path: #{@dir.inspect}")
    end
  end

  describe 'in an Android project' do
    let(:adaptive) { '<adaptive-icon/>' }
    let(:layers) { { 'mipmap-xxxhdpi/brand_icon_foreground.png' => 'foreground' } }
    let(:launchers) { { 'mipmap-xxxhdpi/ic_launcher.png' => 'legacy', 'mipmap-xxxhdpi/ic_launcher_round.png' => 'round' } }

    def manifest(attributes, folder = 'app/src/main')
      put("#{folder}/AndroidManifest.xml", "<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\">\n  <application #{attributes}/>\n</manifest>")
    end

    before do
      serve('android', layers.merge(launchers), { 'mipmap-anydpi-v26/ic_launcher.xml' => adaptive, 'mipmap-anydpi-v26/ic_launcher_round.xml' => adaptive })
      FileUtils.mkdir_p(File.join(@dir, 'app/src/main/res'))
    end

    it 'writes the adaptive and the older icons under the manifest\'s names, in place of every other density' do
      manifest('android:icon="@mipmap/launcher" android:roundIcon="@mipmap/launcher_round"')
      %w[mipmap-hdpi/launcher.webp mipmap-xxxhdpi/launcher.webp mipmap-anydpi-v33/launcher.xml mipmap-hdpi/other.png values/colors.xml].each { |path| put("app/src/main/res/#{path}", 'old') }
      icons("project_path: #{@dir.inspect}", platform: :android)
      expect(files_of('app/src/main/res')).to eq(%w[mipmap-anydpi-v26/launcher.xml mipmap-anydpi-v26/launcher_round.xml mipmap-hdpi/other.png mipmap-xxxhdpi/brand_icon_foreground.png mipmap-xxxhdpi/launcher.png mipmap-xxxhdpi/launcher_round.png values/colors.xml])
      expect(read('app/src/main/res/mipmap-xxxhdpi/launcher_round.png')).to eq(png('round'))
      expect(icons("project_path: #{@dir.inspect}", platform: :android)).to eq([])
    end

    it 'makes no round icon for an app without one, and keeps an icon that is a drawable one' do
      manifest('android:icon="@drawable/logo"')
      icons("project_path: #{@dir.inspect}")
      expect(files_of('app/src/main/res')).to eq(%w[drawable-anydpi-v26/logo.xml drawable-xxxhdpi/logo.png mipmap-xxxhdpi/brand_icon_foreground.png])
    end

    it 'covers each density of the main icon in a flavour\'s own resources, and changes nothing in main' do
      manifest('android:icon="@mipmap/ic_launcher"')
      %w[mipmap-hdpi/ic_launcher.png mipmap-xxxhdpi/ic_launcher.png mipmap-anydpi-v33/ic_launcher.xml].each { |path| put("app/src/main/res/#{path}", 'main') }
      FileUtils.mkdir_p(File.join(@dir, 'app/src/harbor'))
      icons("res_path: #{File.join(@dir, 'app/src/harbor/res').inspect}")
      expect(files_of('app/src/harbor/res')).to eq(%w[mipmap-anydpi-v26/ic_launcher.xml mipmap-anydpi-v33/ic_launcher.xml mipmap-hdpi/ic_launcher.png mipmap-xxxhdpi/brand_icon_foreground.png mipmap-xxxhdpi/ic_launcher.png])
      expect(read('app/src/harbor/res/mipmap-hdpi/ic_launcher.png')).to eq(png('legacy'))
      expect(files_of('app/src/main/res').map { |path| read("app/src/main/res/#{path}") }.uniq).to eq(['main'])
    end

    it 'takes each name from the flavour\'s manifest, and from the main one what that doesn\'t say' do
      manifest('android:icon="@mipmap/launcher" android:roundIcon="@mipmap/launcher_round"')
      { 'harbor' => ['android:icon="@mipmap/harbor"', %w[harbor launcher_round]], 'lumen' => ['android:roundIcon="@mipmap/lumen_round"', %w[launcher lumen_round]] }.each do |flavour, (attributes, names)|
        manifest(attributes, "app/src/#{flavour}")
        icons("res_path: #{File.join(@dir, 'app/src', flavour, 'res').inspect}")
        expect(files_of("app/src/#{flavour}/res").grep(/xxxhdpi/).map { |path| File.basename(path, '.png') }).to eq(['brand_icon_foreground', *names].sort)
      end
    end

    it 'uses the usual names, and says so, when the manifest has a placeholder or can\'t be read' do
      ['android:icon="${appIcon}"', 'android:icon='].each do |attributes|
        manifest(attributes)
        expect(Fastlane::UI).to receive(:important).with(/ic_launcher/)
        icons("project_path: #{@dir.inspect}")
      end
      expect(files_of('app/src/main/res')).to include('mipmap-xxxhdpi/ic_launcher.png', 'mipmap-anydpi-v26/ic_launcher.xml')
    end

    it 'keeps the older icons when App Muster has none for them, and drops a layer it no longer names' do
      serve('android', layers, { 'mipmap-anydpi-v26/ic_launcher.xml' => adaptive })
      manifest('android:icon="@mipmap/ic_launcher"')
      put('app/src/main/res/mipmap-hdpi/ic_launcher.png', 'old')
      put('app/src/main/res/mipmap-xxxhdpi/brand_icon_background.png', 'before')
      icons("project_path: #{@dir.inspect}")
      expect(files_of('app/src/main/res')).to eq(%w[mipmap-anydpi-v26/ic_launcher.xml mipmap-hdpi/ic_launcher.png mipmap-xxxhdpi/brand_icon_foreground.png])
    end

    it 'asks for res_path when the project has no res folder where they are' do
      expect { icons("project_path: #{File.join(@dir, 'app/src').inspect}") }.to raise_error(FastlaneCore::Interface::FastlaneError, /res_path/)
      expect { icons("res_path: #{File.join(@dir, 'app/src/hrbor/res').inspect}") }.to raise_error(FastlaneCore::Interface::FastlaneError, /res_path/)
    end
  end

  describe 'whatever the platform' do
    let(:project) { "project_path: #{File.join(@dir, 'Assets.xcassets').inspect}" }

    before { FileUtils.mkdir_p(File.join(@dir, 'Assets.xcassets')) }

    def serve_ios(badge: nil)
      serve('ios', { 'AppIcon.appiconset/AppIcon-1024.png' => 'ios' }, { 'AppIcon.appiconset/Contents.json' => '{"images":[]}' }, badge: badge)
    end

    it 'asks for the badge and says what the icons are for' do
      serve_ios(badge: 'Beta')
      expect(Fastlane::UI).to receive(:important).with(/Beta.*test/)
      icons("#{project}, badge: ' Beta '")
      expect(requests(:get, '/api/v1/icons').first.uri.query_values).to include('badge' => 'Beta')
    end

    it 'asks without a badge when its variable is empty in this run' do
      serve_ios
      ENV['APP_MUSTER_ICON_BADGE'] = ''
      icons(project)
      expect(requests(:get, '/api/v1/icons').first.uri.query_values.keys).to eq(['bundleId'])
    end

    it 'names the platform of its block, or the one it is given' do
      serve_ios
      icons(project, platform: :ios)
      icons("#{project}, platform: 'ios'", platform: :android)
      expect(requests(:get, '/api/v1/icons').map { |request| request.uri.query_values['platform'] }).to eq(%w[ios ios])
      expect { icons("#{project}, platform: 'web'") }.to raise_error(FastlaneCore::Interface::FastlaneError, /ios or android/)
    end

    it 'fails with the code and the fix when the app has no icons, and writes nothing' do
      stub_request(:get, "#{SpecWorld::API}/api/v1/icons").with(query: hash_including({})).to_return(api_error(404, 'no-icons'))
      expect { icons(project) }.to raise_error(FastlaneCore::Interface::FastlaneError, /no-icons.*Fix: #{Regexp.escape(Fastlane::AppMuster::Errors.fix('no-icons'))}/m)
      expect(files_of('Assets.xcassets')).to eq([])
    end

    it 'writes nothing when an image doesn\'t arrive, after the tries that may help' do
      serve_ios
      stub_request(:get, "#{SpecWorld::API}/api/v1/icons/ios").with(query: hash_including({})).to_return(api_error(503, 'try-again'))
      expect { icons(project) }.to raise_error(FastlaneCore::Interface::FastlaneError, /try-again/)
      expect(@waits.length).to eq(Fastlane::AppMuster::Client::ATTEMPTS - 1)
      stub_request(:get, "#{SpecWorld::API}/api/v1/icons/ios").with(query: hash_including({})).to_return(status: 200, body: '<html>Sign in</html>')
      expect { icons(project) }.to raise_error(FastlaneCore::Interface::FastlaneError, /bad-answer/)
      expect(files_of('Assets.xcassets')).to eq([])
    end

    it 'writes nowhere but in the folder, whatever the answer says' do
      ['../../evil/x.png', '/tmp/x.png', 'a/../../x.png'].each do |path|
        serve('ios', { path => 'ios' }, { 'AppIcon.appiconset/Contents.json' => '{"images":[]}' })
        expect { icons(project) }.to raise_error(FastlaneCore::Interface::FastlaneError, /doesn't know/)
      end
      expect(files_of('.')).to eq([])
    end
  end
end
