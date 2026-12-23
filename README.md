# My closet

A closet app that runs as a plain website. There is nothing to build or install.

## Put it online (free, GitHub Pages)

1. On github.com, create a new **public** repository, for example `closet`. The repository holds only the app's code. Your clothes and photos are never in it.
2. Unzip this folder. On the repository page choose **Add file > Upload files**, drag in everything **inside** the folder (including `icons`), and press **Commit changes**.
3. Open **Settings > Pages**. Under Branch pick `main` and `/ (root)`, then **Save**.
4. After a minute or two the site is at `https://YOUR-USERNAME.github.io/closet/`.

## Put it on an iPhone or iPad

Open the site in Safari, then **Share > Add to Home Screen**. It then opens like an app and works offline. Add your clothes from that icon, because the Home Screen app and Safari can keep separate storage.

## Move your closet from the Claude version

1. In the Claude version, open the Closet tab and press **Back up closet**.
2. In this site, press **Restore a backup** and choose that file.

## Where things are saved

Out of the box, everything stays in the browser on that one device. Clearing the browser's website data erases it, so press **Back up closet** now and then. On an iPhone you can save the backup to Files > iCloud Drive.

## Optional: automatic iCloud sync

This needs a paid Apple Developer membership. It has been tested only against a stand-in for Apple's service, never the real one, and developers have reported sign-in failures with Apple's web version of iCloud.

1. In your Apple Developer account, open **Certificates, Identifiers & Profiles > Identifiers**, add an **iCloud Container**, and name it like `iCloud.com.yourname.closet`.
2. Open CloudKit Console (icloud.developer.apple.com), then CloudKit Database, and pick that container and the Development environment.
3. Under Schema, add two record types: `Doc` with a String field named `data`, and `Photo` with an Asset field named `file`.
4. Under **Tokens & Keys**, create an API token. Set the sign-in callback to post message, and allow only your site's origin, such as `https://YOUR-USERNAME.github.io`.
5. Put the container name and token in `config.js` and upload that file again.
6. Once it works, deploy the schema to Production, make a Production token, and set `environment` to `'production'`.

People who use Advanced Data Protection must allow iCloud access on the web in their Apple settings.

## Differences from the Claude version

Claude's tag suggestions, outfit finding and match suggestions only work inside Claude. Here the main color is still filled in for you, and the rest is done by hand.

## Credits

The background removal model is U²-Netp (Qin et al., Apache License 2.0), run with TensorFlow.js.
