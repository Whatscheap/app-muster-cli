describe Fastlane::AppMuster::Token do
  it 'takes the tokens App Muster makes (packages/domain uploadTokenFrom)' do
    expect(described_class.problem(SpecWorld::TOKEN)).to be_nil
    expect(described_class.problem(SpecWorld::OTHER_TOKEN)).to be_nil
  end

  it 'tells a missing token from a cut or mistyped one' do
    expect(described_class.problem(nil)).to eq('token-missing')
    expect(described_class.problem('')).to eq('token-missing')
    expect(described_class.problem(SpecWorld::TOKEN[0..-2])).to eq('token-malformed')
    expect(described_class.problem("#{SpecWorld::TOKEN}x")).to eq('token-malformed')
    expect(described_class.problem(SpecWorld::TOKEN.sub('amu_', 'amx_'))).to eq('token-malformed')
    expect(described_class.problem(SpecWorld::TOKEN.sub('Spec', 'Spek'))).to eq('token-malformed')
    expect(described_class.problem("#{SpecWorld::TOKEN[0..-2]}h")).to eq('token-malformed')
    expect(described_class.problem(" #{SpecWorld::TOKEN}")).to eq('token-malformed')
  end
end
