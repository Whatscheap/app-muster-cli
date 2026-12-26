lib = File.expand_path('lib', __dir__)
$LOAD_PATH.unshift(lib) unless $LOAD_PATH.include?(lib)
require 'fastlane/plugin/app_muster/version'

Gem::Specification.new do |spec|
  spec.name = 'fastlane-plugin-app_muster'
  spec.version = Fastlane::AppMuster::VERSION
  spec.authors = ['App Muster']
  spec.summary = 'Hands IPAs and AABs to App Muster, every flavour one Gradle call built in one step, and puts a brand\'s icons into its project.'
  spec.homepage = 'https://appmuster.com'
  spec.license = 'MIT'
  spec.files = Dir['lib/**/*'] + %w[README.md LICENSE]
  spec.require_paths = ['lib']
  spec.metadata['source_code_uri'] = 'https://github.com/Whatscheap/app-muster-cli'
  spec.metadata['rubygems_mfa_required'] = 'true'
  # fastlane's own minimum since November 2026. No dependency on fastlane (the template's advice: it loads us).
  spec.required_ruby_version = '>= 3.2'
end
