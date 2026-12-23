require 'zip'

describe Fastlane::AppMuster::Identity do
  # aapt2's protobuf (frameworks/base/tools/aapt2/Resources.proto): a length-delimited field, and a varint one.
  def bytes_field(number, value)
    value = value.b
    varint((number << 3) | 2) + varint(value.bytesize) + value
  end

  def varint_field(number, value)
    varint(number << 3) + varint(value)
  end

  def varint(value)
    out = ''.b
    loop do
      byte = value & 0x7f
      value >>= 7
      out << (value.zero? ? byte : byte | 0x80).chr
      return out if value.zero?
    end
  end

  # An XmlNode whose root element has these attributes (namespace, name, value, resource id).
  def manifest(root, attributes)
    element = bytes_field(1, bytes_field(2, 'http://schemas.android.com/apk/res/android')) + bytes_field(3, root)
    attributes.each do |namespace, name, value, resource_id|
      attribute = bytes_field(1, namespace) + bytes_field(2, name) + bytes_field(3, value)
      attribute += varint_field(5, resource_id) if resource_id
      element += bytes_field(4, attribute)
    end
    element += bytes_field(5, bytes_field(1, bytes_field(3, 'uses-sdk')))
    bytes_field(1, element) + bytes_field(3, varint_field(1, 2))
  end

  def zip(name, entries)
    file(name, '').tap do |path|
      File.delete(path)
      Zip::File.open(path, create: true) do |zip|
        entries.each { |entry, bytes| zip.get_output_stream(entry) { |io| io.write(bytes) } }
      end
    end
  end

  let(:android) { 'http://schemas.android.com/apk/res/android' }
  let(:harbor) { [['', 'package', 'com.example.harbor']] }
  let(:versions) { [[android, 'versionCode', '290', 0x0101021b], [android, 'versionName', '3.5.0', 0x0101021c]] }

  def aab(name, root = 'manifest', attributes = harbor, entry = 'base/manifest/AndroidManifest.xml')
    zip(name, entry => manifest(root, attributes))
  end

  it "reads an AAB's package, version and version code from its base module's manifest" do
    expect(described_class.of(aab('harbor.aab', 'manifest', [versions[0], *harbor, versions[1]]))).to eq(bundleId: 'com.example.harbor', version: '3.5.0', build: '290')
    # By the attribute's resource ID or its name; a version code in hex; a reference to a resource is no value.
    by_name = [['', 'versionCode', '0x122'], [android, 'versionCode', '0x122'], [android, 'versionName', '@string/version']]
    expect(described_class.of(aab('hex.aab', 'manifest', harbor + by_name))).to eq(bundleId: 'com.example.harbor', version: nil, build: '290')
  end

  it 'reads nothing from a feature module, another root, a package of another namespace, a cut manifest, or a file that is not a zip' do
    expect(described_class.of(aab('feature.aab', 'manifest', harbor, 'feature/manifest/AndroidManifest.xml'))).to eq({})
    expect(described_class.of(aab('root.aab', 'application'))).to eq({})
    expect(described_class.of(aab('ns.aab', 'manifest', [[android, 'package', 'com.example.other']]))).to eq({})
    expect(described_class.of(zip('cut.aab', 'base/manifest/AndroidManifest.xml' => manifest('manifest', harbor)[0..-9]))).to eq({})
    expect(described_class.of(file('harbor.aab', 'not a zip'))).to eq({})
  end

  it "reads an IPA's bundle ID, version and build from its app's Info.plist" do
    plist = '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.harbor</string>' \
            '<key>CFBundleShortVersionString</key><string>3.5.0</string><key>CFBundleVersion</key><string>290</string></dict></plist>'
    expect(described_class.of(zip('Harbor.ipa', 'Payload/Harbor.app/Info.plist' => plist))).to eq(bundleId: 'com.example.harbor', version: '3.5.0', build: '290')
    expect(described_class.of(file('Harbor.ipa', 'not a zip'))).to eq({})
  end

  it 'declares what the file says, with what the lane gives over it' do
    path = aab('harbor.aab', 'manifest', harbor + versions)
    stub_request(:post, "#{SpecWorld::API}/api/v1/builds").to_return(json(200, build_record('bld-1', 'held')))
    options = "api_url: '#{SpecWorld::API}', api_token: '#{SpecWorld::TOKEN}', file: #{path.inspect}"
    run_lane("app_muster_upload(#{options})")
    run_lane("app_muster_upload(#{options}, app_identifier: 'com.example.harborpro', build_number: 291)")
    expect(requests(:post, '/api/v1/builds').map { |request| JSON.parse(request.body).slice('bundleId', 'version', 'build') })
      .to eq([{ 'bundleId' => 'com.example.harbor', 'version' => '3.5.0', 'build' => '290' }, { 'bundleId' => 'com.example.harborpro', 'version' => '3.5.0', 'build' => '291' }])
  end
end
