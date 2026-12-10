# Brief for the owner's assistant (Muse): accounts and hosting for the PlainDose Telegram bot

Background: a Telegram bot is being built in this repository, branch `claude/blissful-feynman-c3mt5f`, folder `ventures/glp1/bot/`. Another assistant writes the code. Your job is the accounts and the deployment environment. Whenever something needs the owner in person (a login, a verification code, a payment, or anything you are unsure about), stop and ask the owner. Do not work around it.

## Rules (read first)
- Tokens, keys and passwords are kept only in one file on the owner's computer: `~/plaindose-secrets.env`, readable by the owner only (`chmod 600`). Never paste them into a chat, an email or a document, and never commit them to GitHub.
- This repository is public. Do not write the owner's name, phone number, email address or company name into any file in it.
- Do not pay for anything and do not add a payment card. If a step cannot continue without payment, stop and ask.

## 1. Create the Telegram bot
1. In Telegram, open @BotFather (the verified one) and send `/newbot`.
2. Display name: `PlainDose`.
3. Username: try `PlainDoseBot`, then `PlainDose_bot`, then `PlainDoseTestBot`; use the first one that is free.
4. Write the token BotFather gives into `~/plaindose-secrets.env` as one line: `TELEGRAM_BOT_TOKEN=<token>`.
5. Send `/setprivacy`, choose this bot, choose Enable (it only needs private chats).
6. Send `/setdescription` and enter: `A simple log for GLP-1 shots and pills. Not medical advice.`

## 2. Find the owner's Telegram user ID
During testing the bot answers the owner only. In Telegram open @userinfobot and press Start; it replies with a numeric ID. Add it to the same file: `TELEGRAM_OWNER_ID=<number>`. It is not a password, but it does not go into the repository either.

## 3. Prepare Cloudflare
1. Create a free Cloudflare account with the owner's email (ask the owner when a verification email must be opened). Free plan only.
2. On this computer install the Cloudflare command-line tool: `npm install -g wrangler`, then run `wrangler login`; a browser opens for the owner to approve.
3. Run `wrangler whoami` and confirm it shows the account.

## 4. Report and wait
Tell the owner four things: the bot's final username; which two variable names are in `~/plaindose-secrets.env` (names only, never the values); whether `wrangler whoami` succeeded; any step that could not be done.

Then wait. Deployment steps will appear in `ventures/glp1/bot/DEPLOY.md`, which does not exist yet. Do not deploy anything before it does.
