require 'fastlane/plugin/app_muster/version'

module Fastlane
  # fastlane-plugin-app_muster: the actions app_muster_upload and app_muster_icons (actions/) and the upload API's client (helper/).
  module AppMuster
    # Every Ruby file of the plugin (the fastlane plugin template's loader).
    def self.all_classes
      Dir[File.expand_path('**/{actions,helper}/*.rb', File.dirname(__FILE__))]
    end
  end
end

Fastlane::AppMuster.all_classes.each do |current|
  require current
end
