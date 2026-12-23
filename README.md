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

Everything is saved on the device first, so the closet works offline. Until you set up login, it stays in that one browser, and clearing the browser's website data erases it. Press **Back up closet** now and then.

## Set up login and syncing (free, Supabase)

1. **Make a project.** Sign up at supabase.com and create a project. It asks for a database password: save it in your password manager. This site never needs it.
2. **Run the setup script.** In the project, open **SQL Editor**, start a new query, paste in everything from `setup.sql`, and press **Run**. It should say it succeeded. This makes the table and the private photo storage, and limits each person to their own closet.
3. **Tell it your address.** Under **Authentication > URL Configuration**, set **Site URL** to your site's address, such as `https://YOUR-USERNAME.github.io/closet/`, and add the same address under **Redirect URLs**.
4. **Turn off email confirmation.** Under **Authentication > Sign In / Providers > Email**, switch off **Confirm email**. Supabase's built-in email only reaches your own project team, so friends would never get the message.
5. **Connect the site.** Press **Connect** at the top of the project (or open **Settings > API Keys**). Copy the project URL and the **publishable** key into `config.js`, between the quotes. On GitHub you can do that by opening `config.js` and pressing the pencil. Never use the key that starts with `sb_secret_`.
6. **Create your account.** Reload the site, press **Sign in**, then **Create an account**. If this device already has a closet, it offers to add it to your account.
7. **Close the door.** Once everyone has an account, switch off new sign-ups under **Authentication > Sign In / Providers**. Until then, anyone who finds the site can make an account and use your storage. They still can't see anyone's closet.

### Good to know

- The publishable key is meant to be public. The rules in `setup.sql` are what protect people's closets, so don't skip that step.
- As the project's owner, you can technically see everyone's items and photos in the Supabase dashboard.
- A free project pauses after a week without use. Press restore in the Supabase dashboard; nothing is lost, and the site keeps working on each device meanwhile.
- "Forgot password" emails reach only your own project team until you connect an email service under **Authentication > Emails > SMTP Settings**.
- If the same item is changed on two devices, the change that syncs last wins.

## Differences from the Claude version

Claude's tag suggestions, outfit finding and match suggestions only work inside Claude. Here the main color is still filled in for you, and the rest is done by hand.

## Credits

The background removal model is U²-Netp (Qin et al., Apache License 2.0), run with TensorFlow.js. Login uses supabase-js (MIT License).
