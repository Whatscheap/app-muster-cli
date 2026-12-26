require 'digest'
require_relative 'client'
require_relative 'uploader'

module Fastlane
  module AppMuster
    # A screenshot folder to App Muster (apps/cli/src/screenshots.ts uploadFolder): every PNG and JPEG declared by its
    # path inside, a PUT for each one App Muster takes (three tries on its URL; 412: an earlier try landed), then
    # complete, whose answer says how many screenshots each size took in the brand's Prepare for review › Images, or in
    # a live app's store listing.
    class Screenshots
      PUT_ATTEMPTS = 3
      IMAGE = /\.(png|jpe?g)\z/i

      # outcome as Uploader's (:accepted, :refused, :auth, :unreachable); set: App Muster's answer when it took them.
      FolderResult = Struct.new(:folder, :outcome, :set, :error, keyword_init: true)

      # Every image in the folder and the folders in it (fastlane's screenshots.html isn't one), by its path inside
      # with / between folders, in code-point order: the order the screenshots take.
      def self.images_in(folder)
        Dir.glob('**/*', base: folder).select { |path| path.match?(IMAGE) && File.file?(File.join(folder, path)) }.sort
      end

      # on_put_retry: told (path, error, seconds) before each wait for another PUT.
      def initialize(client, on_put_retry: nil)
        @client = client
        @on_put_retry = on_put_retry
      end

      # bundle_id: the app's bundle ID or package name; platform: 'ios' or 'android', needed only when both apps have it.
      def upload(folder, bundle_id:, platform: nil)
        paths = self.class.images_in(folder)
        return refused(folder, Client::ApiError.new(status: 0, code: 'no-screenshots', message: "There are no PNG or JPEG files in #{folder}."), :refused) if paths.empty?

        files = paths.map { |path| { path: path, size: File.size(File.join(folder, path)), md5: Digest::MD5.file(File.join(folder, path)).hexdigest } }
        declared = @client.declare_screenshots({ platform: platform, bundleId: bundle_id, files: files }.compact)
        return refused(folder, declared.error) if declared.error

        error = put_all(folder, paths, declared.data['files'])
        return refused(folder, error, :unreachable) if error

        completed = @client.complete_screenshots(declared.data['id'])
        return refused(folder, completed.error) if completed.error

        FolderResult.new(folder: folder, outcome: :accepted, set: completed.data)
      end

      private

      # Each file App Muster answered an upload for: nil when all landed, else the error of the one that didn't.
      def put_all(folder, paths, entries)
        entries.each do |entry|
          next unless entry['upload'] && paths.include?(entry['path'])

          error = put(entry, File.join(folder, entry['path']))
          return error if error
        end
        nil
      end

      # One file to its URL: nil when it landed, else the last try's error.
      def put(entry, path)
        attempt = 0
        loop do
          attempt += 1
          answer = @client.put(entry['upload'], path, File.size(path))
          return nil if answer[:ok]
          return answer[:error] if attempt >= PUT_ATTEMPTS

          wait = Client.backoff(attempt)
          @on_put_retry&.call(entry['path'], answer[:error], wait)
          @client.sleeper.call(wait)
        end
      end

      def refused(folder, error, outcome = Uploader.outcome_of(error.status))
        FolderResult.new(folder: folder, outcome: outcome, error: error)
      end
    end
  end
end
