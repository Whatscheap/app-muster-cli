require 'fileutils'

module Fastlane
  module AppMuster
    # The files an action changes in a project. A file that is as it should be is left alone, so a lane run again
    # changes nothing, and what was changed can be said, or committed.
    class ProjectChanges
      attr_reader :written, :removed

      def initialize
        @written = []
        @removed = []
      end

      def paths
        written + removed
      end

      def write(path, bytes)
        return if File.file?(path) && File.binread(path) == bytes.b

        FileUtils.mkdir_p(File.dirname(path))
        File.binwrite(path, bytes)
        @written << path
      end

      def remove(path)
        return unless File.file?(path)

        File.delete(path)
        @removed << path
      end
    end
  end
end
