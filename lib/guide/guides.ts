import { brand } from '@/config/brand';

/**
 * What "Learn How It Works" says about each feature (components/lovable/guide). One entry per feature, always with the
 * same five parts. Keep them short and in plain words, and change them together with the feature they describe:
 * tests/guides.test.mjs checks that every button has a guide and every guide is complete.
 */
export interface Guide {
  title: string;
  /** What it is */
  overview: string;
  /** Why someone would use it */
  purpose: string;
  steps: string[];
  example: string;
  tips: string[];
}

const S = brand.shortName;
const CLOUD = brand.cloudName;

const guide = (g: Guide) => g;

export const GUIDES = {
  // ---------------------------------------------------------------- start
  start: guide({
    title: 'Build your first page or app',
    overview: `You describe what you want in everyday words and ${S} writes it for you. A working preview opens next to a chat, and you keep improving the result by asking for changes.`,
    purpose: 'Get a real website, funnel, booking page or small app without coding, a designer or a blank page to start from.',
    steps: [
      'Type what you want in the box. Say who it is for and which parts it needs.',
      'If you like, press + to add up to 4 pictures or a link to a design you like.',
      'Press the send button. The builder opens and your preview appears while the parts are made.',
      'Ask for changes in the chat, then press Publish when you are happy.',
    ],
    example: '“A landing page for my yoga studio in Pune with class times, prices, photos of the teachers and a form to book a free trial class.”',
    tips: [
      'Say what a visitor should do on the page, such as book, buy or call. The result gets much better.',
      `Name the sections, colours and exact texts you want. ${S} checks the finished page against your message and adds what is missing.`,
      'Not sure what to write? Open Templates, press one, and change the words it puts in the box.',
      'Nothing is sent until you press the send button, so take your time.',
    ],
  }),
  clone: guide({
    title: 'Clone a website',
    overview: `Give ${S} the address of an existing website. It reads the page and builds a new, editable version, or takes only its colours, fonts and tone for something new.`,
    purpose: 'Move an old site you own to a fresh design, or stay in your brand style without describing every colour.',
    steps: [
      'Press the start menu next to the box and choose Clone a website.',
      'Paste an address, or type a few words to search for a site and pick one.',
      'Choose “Recreate the site” and a style, or “Use its brand for something new” and say what to build.',
      'Press the send button and wait for the preview.',
    ],
    example: 'Paste mybakery.com, choose “Use its brand for something new” and write “a one-page offer for Diwali gift boxes with an order form”.',
    tips: [
      'Only copy websites that are yours, or that you may use.',
      'Pages behind a login can’t be read.',
      'Building from your own words works without this and is often quicker for a simple page.',
    ],
  }),
  projects: guide({
    title: 'Your projects',
    overview: 'Everything you build is saved here by itself, with a picture of how it looks. A project holds the app, its files and the chat you had about it.',
    purpose: 'Carry on where you stopped, keep several ideas apart and find your best work quickly.',
    steps: [
      'Press a project’s picture to open it in the builder.',
      'Use the ⋯ menu to rename it, star it, visit its live site or delete it.',
      'Use the tabs to see recent, starred or published projects, and the search to find one by name.',
    ],
    example: 'Star the three client websites you work on every week. They then sit together under Starred in the left menu.',
    tips: [
      'Deleting a project doesn’t take its published website offline. Do that under My sites.',
      'Rename projects early. “Untitled” is hard to find a month later.',
    ],
  }),
  sites: guide({
    title: 'My sites',
    overview: 'A list of the websites you put online, each with its address, its status and its settings.',
    purpose: 'See in one place what your visitors can reach, connect your own domains and take a site offline when you need to.',
    steps: [
      'Find the site and look at its status: live, going online, or offline.',
      'Press Domains to connect an address you own, or SEO to change how it looks in Google.',
      'Press Unpublish to take it offline. Its address and settings are kept.',
      'To publish changes, open the project in the builder and press Publish.',
    ],
    example: 'A campaign ended. Press Unpublish on its page, and visitors see that it is paused until you publish it again.',
    tips: [
      'Unpublish can be undone by publishing again. Delete can’t: the addresses stop working for good.',
      'If a publish failed, “Why the last publish failed” shows the reason.',
    ],
  }),

  // ---------------------------------------------------------------- builder
  builder: guide({
    title: 'The builder',
    overview: 'This is where you make your app. You write in the chat on the left and see the result on the right, and every change is saved in your project.',
    purpose: 'Change anything about your app by asking for it, and see it at once as your visitors will.',
    steps: [
      'Write one change in the chat, such as “make the header blue”, and press Send.',
      'Watch the steps in the chat. The preview updates when they are done.',
      'Use the tabs at the top: Preview shows the app, Code its files, and More everything behind it, such as data, payments and visitors.',
      'Press Publish at the top right to put it online.',
    ],
    example: '“Add a section with three customer reviews under the prices, with a photo and five stars for each.”',
    tips: [
      'Small, clear requests work better than one long list.',
      'You can write your next message while the AI works. It waits until you send it.',
      'Under each of your messages, Rewind takes the app back to how it was before it.',
      'Visitors see your changes only after you publish again.',
    ],
  }),
  history: guide({
    title: 'Version history',
    overview: 'Each change made during this visit to the builder is kept as a version, up to the last 30, so you can go back to any of them.',
    purpose: 'Try things without fear. If you don’t like a result, one press brings the earlier app back.',
    steps: ['Press the clock at the top of the builder.', 'Find the version by its name and time. The top one is what you have now.', 'Press Restore.'],
    example: 'You asked for a dark design and miss the light one. Restore the version from just before that message.',
    tips: [
      'Restoring adds a new version, so you can also go forward again.',
      'The list starts again each time you open the builder. For a lasting history, connect Git under More.',
      'It brings back the app’s files, not the data people saved in it. Backups are under Cloud, Database.',
    ],
  }),
  'visual-edits': guide({
    title: 'Visual edits',
    overview: 'Click any part of your page and change its words, colours, size or corners yourself, or draw and comment on the page to show what you mean.',
    purpose: 'Point at a thing instead of describing where it is. Best for small, exact changes.',
    steps: [
      'Turn on Visual edits with the button in the message box.',
      'Click a part of the page. Hold Ctrl and click to pick several.',
      'Change it in the panel beside it, or write what should change.',
      'Press Apply. The change is added to your message, or saved right away if you only changed words.', 'Press Send in the chat to have your message carried out.',
    ],
    example: 'Click your “Buy now” button, choose a brighter background and larger text, and press Apply.',
    tips: ['Keys: V selects, T edits text, P draws, C comments, and Esc stops.', 'To change the same thing in many places, pick them all first and change them once.'],
  }),
  code: guide({
    title: 'Code',
    overview: `These are the real files of your app, as ${S} writes them. You can read them, search them and download them all.`,
    purpose: 'Hand your app to a developer, keep your own copy or see exactly what changed. You never need this page to build.',
    steps: ['Press a file on the left to read it.', 'Files changed in the last edit are marked.', 'Press Download codebase for everything in one ZIP file.'],
    example: 'A developer friend offers to help. Download the codebase and send them the ZIP file.',
    tips: ['To change the code, ask in the chat, or connect Git under More and work in your own editor.', 'Your code belongs to your project, and you can take it anywhere.'],
  }),
  model: guide({
    title: 'Choosing an AI model',
    overview: `The model is the AI that writes your app. ${brand.aiName} is ready for everyone whose account includes it. Other models appear when you connect your own AI.`,
    purpose: 'Pick the AI that fits your plan and the size of the job.',
    steps: ['Press the model’s name in the message box.', 'Choose where it is paid from, such as your plan or your own key.', 'Press a model. It is used from your next message on.'],
    example: `Stay on ${brand.aiName} for everyday changes, and switch to a stronger model on your own AI plan for a big redesign.`,
    tips: ['Changing the model never changes your app.', 'To add other models, open More, then AI. Your plan decides whether you can use your own AI.'],
  }),
  publish: guide({
    title: 'Publish your app',
    overview: 'Publishing puts your app on the internet at an address of its own, so anyone with the link can open it.',
    purpose: 'Until you publish, only you see your app. Publish to share it, take orders and collect leads.',
    steps: [
      'Press Publish at the top right of the builder.',
      `Check the suggested address. Press the pencil to choose another, or let ${S} pick one.`,
      'Look at Security findings and fix the red ones first.',
      'Press Publish and wait about a minute. Then copy your link and share it.',
    ],
    example: 'Your app gets an address like my-yoga-studio.vercel.app. Send it on WhatsApp or put it in your Instagram profile.',
    tips: [
      'Changes you make later stay private until you press Publish changes.',
      'If a publish fails, visitors keep seeing the version before it.',
      'You can connect your own domain afterwards.',
    ],
  }),
  domains: guide({
    title: 'Your own domain',
    overview: 'Connect an address you own, such as yourbusiness.com, so people don’t see the free one.',
    purpose: 'Your own name looks professional, is easier to remember and stays yours.',
    steps: [
      'Publish your app first.',
      'Type your domain and press Connect.',
      'Copy the records shown into the DNS settings at the company where you bought the domain.',
      'Come back and press Check again until it says Active.',
    ],
    example: 'You own greenleafcafe.in. Add the records at your domain company, and within a day at most two the café’s site opens there.',
    tips: [
      'DNS is the internet’s address book. A change can take from a few minutes up to 48 hours.',
      'The lock in the browser (HTTPS) is set up for you.',
      `${S} doesn’t sell domains. Any domain company will do.`,
    ],
  }),
  hosting: guide({
    title: 'Hosting',
    overview: 'Hosting is the service that keeps your website online. Your team’s hosting is used unless you connect your own Vercel account.',
    purpose: 'Most people never touch this. Connect your own account only when you want the sites, and their costs, to be yours.',
    steps: [
      'Look at “New sites are published to” to see what is used now.',
      'To use your own, make a token in Vercel under Account Settings, Tokens.',
      'Paste the token and press Connect. If it can use several teams, choose one.',
    ],
    example: 'A client wants to own everything. Connect their Vercel account before you publish, and the site is theirs from day one.',
    tips: [
      'Only new sites go to the new account. Sites you already published stay where they are.',
      'If the token has an end date, publishing stops on that day until you connect a new one.',
    ],
  }),
  security: guide({
    title: 'Security findings',
    overview: `Before you publish, ${S} reads your app’s code and points out common mistakes, such as a secret key left in a page or personal details that everyone can read.`,
    purpose: 'Protect your visitors and your accounts before the app is public.',
    steps: ['Open Publish and press Security findings.', 'Start with the ones under “Fix before publishing”.', 'Press Ask AI to fix, then send the message it puts in the chat.', 'Press Check again.'],
    example: '“A secret key is in the code” shows up. Ask the AI to move it to Secrets, where visitors can’t see it.',
    tips: ['“None” means none of the common mistakes were found. No check can find everything.', 'If a real key was ever online, replace it at the service it came from.'],
  }),

  // ---------------------------------------------------------------- more: analytics
  analytics: guide({
    title: 'Analytics',
    overview: 'Numbers about your published app: how many people came, from where, on which device, and how many sent a form.',
    purpose: 'See whether your page and your ads work, and which part to improve next.',
    steps: [
      'Publish your app. Counting starts by itself.',
      'Choose the dates at the top.',
      'Press Page views, Opt-ins or Opt-in rate to change the chart.',
      'Scroll down for pages, devices, places and where visitors came from.',
    ],
    example: '500 views but only 5 opt-ins is a rate of 1%. Try a shorter form or a clearer headline, and compare next week.',
    tips: [
      'Visits to the preview aren’t counted, so your own testing doesn’t spoil the numbers.',
      'No cookies are used, and part of each visitor’s IP address is left out.',
      'Compare whole weeks. Single days jump around.',
    ],
  }),
  submissions: guide({
    title: 'Form submissions',
    overview: 'Every answer people send through the forms in your app lands here, with the date, the contact details and the form it came from.',
    purpose: 'Never miss a lead. Read, search and download answers without setting up email first.',
    steps: [
      'Ask the AI to add a form to your app if you don’t have one.',
      'Send a test through the form. It appears here.',
      'Press a row to read the whole answer.',
      'Use Export for a file that opens in Excel, or Create workflow to be told about each new one.',
    ],
    example: 'A visitor fills in “Book a free trial class”. You see their name and phone number here and call them back.',
    tips: ['“Sent from: Preview” marks your own tests.', 'Deleted submissions can’t be brought back here. Export first when in doubt.'],
  }),
  workflows: guide({
    title: 'Workflows',
    overview: 'A workflow does one thing by itself when a form is sent or a chat starts: send an email, post to Slack or call a web address.',
    purpose: 'Answer leads in minutes instead of looking for them. It works while you sleep.',
    steps: [
      'Press Create workflow above the list.',
      'Choose which form starts it, or any form.',
      'Choose what happens, and fill in who gets it.',
      'Save it, then press Test to send one try.',
    ],
    example: 'When “Contact” is sent, email sales@yourcompany.com with the visitor’s answers.',
    tips: [
      'Email goes through your Gmail and Slack through your Slack account, so connect those first.',
      'A web address (webhook) passes the answers on to tools like Zapier, Make or n8n.',
      'Turn a workflow off with its switch instead of deleting it.',
    ],
  }),
  'chat-leads': guide({
    title: 'Chat conversations',
    overview: 'Every chat that visitors start on your app, with their contact details, the page they were on and the messages.',
    purpose: 'Answer questions while people are still interested, and keep their details for later.',
    steps: [
      'Press a chat to open it.',
      'Write your answer and press Send. A live chat shows it on the visitor’s screen.',
      'Close the chat when you are done. You can open it again at any time.',
    ],
    example: 'Someone asks “Do you deliver to Surat?”. You answer here, and they read it on your website a moment later.',
    tips: [
      'A number next to Chat Widgets means someone is waiting.',
      'Answering by email needs a connected Gmail. Without it, write from your own mail app.',
      'No chat on your site yet? Add one under Chat Widgets in this menu.',
    ],
  }),
  'chat-widgets': guide({
    title: 'Chat widgets',
    overview: 'A chat button in the corner of your website. Live chat is for answering right away; SMS / Email chat takes a message and you answer later.',
    purpose: 'Many visitors have one question before they buy. Let them ask it on the page.',
    steps: [
      'Press Add a chat widget and choose the kind.',
      'Change its title, welcome text, colour and corner. The picture shows how it will look.',
      'Choose what visitors fill in.',
      'Save. If your published site doesn’t show it, publish once more.',
    ],
    example: 'A clinic with nobody at the desk in the evening uses SMS / Email chat: “Leave your number and we’ll call you tomorrow morning.”',
    tips: ['Use Live chat only when somebody can answer. A quick reply matters most.', 'Later changes to the look show on your site right away.', 'Add a consent text if your country asks for one.'],
  }),

  // ---------------------------------------------------------------- more: cloud
  cloud: guide({
    title: CLOUD,
    overview: `${CLOUD} is the part of your app that visitors don’t see: it remembers data, lets people sign in and stores files. It comes with ${S}, with nothing to install.`,
    purpose: 'A page alone forgets everything when it is closed. With this, your app can keep orders, accounts and pictures.',
    steps: [
      'Turn it on, or ask the AI for something that needs saving. It is then set up for you.',
      'Open Database to see what your app has saved.',
      'Open Users for the people who signed up, and Storage for files.',
      'Keep keys for other services in Secrets.',
    ],
    example: '“Let visitors sign up and save their favourite recipes” gives your app accounts, a table of favourites and sign-in, all in one request.',
    tips: ['Pause it under Advanced settings to stop all saving without losing anything.', 'You can use your own Supabase project instead, if you already have one.'],
  }),
  database: guide({
    title: 'Database',
    overview: 'Your app keeps what it saves in tables, like sheets in Excel. Each table holds one kind of thing, and each row is one of them.',
    purpose: 'Look up, correct or download what people entered, without asking the AI or a developer.',
    steps: [
      'Press a table to see its rows.',
      'Use Filters to narrow the list, or press a column’s name to sort it.',
      'Press a row to change it, or Add row to make one.',
      'Export CSV saves the rows as a file for Excel or Google Sheets.',
    ],
    example: 'Open “bookings”, filter “date is 14 February” and see everyone who is coming that day.',
    tips: [
      'Your app shows changes right away, so be careful on a live site.',
      'For a new table or field, ask the AI: “also save the visitor’s city”.',
      'Optimize checks for things that slow your app down.',
    ],
  }),
  'access-rules': guide({
    title: 'Access rules',
    overview: 'Rules decide who may read, add, change or delete what your app keeps. The server checks them every time, whatever a page asks for.',
    purpose: 'Keep private things private. One visitor should never see another visitor’s details.',
    steps: [
      'Find the table or bucket and read its rules: what is allowed, to whom, and for which rows or files.',
      'If a table should be stricter, ask the AI to use another kind of table for it.',
      'For files, choose public or private when you make the bucket.',
    ],
    example: 'A “private” table for diary notes: each person sees only their own, and everyone else sees nothing.',
    tips: ['A table’s kind comes from the start of its name, which is why it can’t be switched here.', 'Before you publish, check that nothing with phone numbers or addresses says “Every visitor” next to “Read”.'],
  }),
  backups: guide({
    title: 'Backups',
    overview: 'A copy of your tables, accounts and products is made every night. You can also make one yourself.',
    purpose: 'If something is deleted or spoiled, you can go back to an earlier day.',
    steps: ['Press Back up now before a big change.', 'To go back, find the day and press Restore.', 'Read what will change and confirm. A copy of today is made first.'],
    example: 'You deleted the wrong rows this morning. Restore last night’s copy and they are back.',
    tips: ['Seven daily copies and your last three own copies are kept.', 'Files and your app’s code aren’t part of a backup.', 'Restoring removes rows that were added after that copy, also on your live site.'],
  }),
  users: guide({
    title: 'Users of your app',
    overview: `The people who made an account in the app you built. They are your app’s customers or members, not people who use ${S}.`,
    purpose: 'Help someone who can’t sign in, give a colleague more rights or see how fast you grow.',
    steps: [
      'Ask the AI to add sign-in to your app if it has none.',
      'Find a person with the search.',
      'Use the buttons in their row to set a new password, make them an admin or delete them.',
      'Add user makes an account for someone yourself.',
    ],
    example: 'A member forgot their password. Set a new one here and tell it to them yourself, for example by phone.',
    tips: ['Admins of your app can read everything it keeps. Give that only to people you trust.', 'Deleting an account keeps what the person added, but it no longer belongs to anyone.'],
  }),
  'auth-settings': guide({
    title: 'Sign-in settings',
    overview: 'Choose how people sign in to your app, whether new people may join and where they land after paying.',
    purpose: 'Open your app to everyone, or keep it for a closed group.',
    steps: [
      'Press Email to turn email sign-in on or off and set the shortest password.',
      'Turn off “Allow new sign-ups” to close registration.',
      'Turn on “Anonymous users” to let visitors start without an account.',
      'Under Advanced, add the addresses people may return to after a payment.',
    ],
    example: 'A private members’ area: turn off new sign-ups and add each member yourself under Users.',
    tips: ['Closing sign-ups doesn’t lock out people who already have an account.', 'If checkout doesn’t start, a missing address under Redirect URLs is the usual reason.'],
  }),
  storage: guide({
    title: 'Storage',
    overview: 'The files of your app: pictures, PDFs and other things people upload. They sit in buckets, which are simply folders with their own rules.',
    purpose: 'Find, share and clean up files, and decide who may open them.',
    steps: ['Press a bucket to see its files.', 'Upload files yourself, or copy a file’s address to use it on a page.', 'Press New bucket for a separate kind of file.', 'Set the largest file people may upload.'],
    example: 'Make a private bucket called “invoices”. Each customer can then open only the invoices they uploaded.',
    tips: ['Files in a public bucket open for anyone who has the address.', 'Deleted files can’t be brought back: backups don’t include them.', 'Smaller pictures make your site faster.'],
  }),
  secrets: guide({
    title: 'Secrets',
    overview: 'A safe place for the keys your app needs to use other services. Only the server part of your app can read them, never a visitor’s browser.',
    purpose: 'A key in your page can be stolen and used at your cost. Kept here, nobody sees it.',
    steps: [
      'Copy the key from the service you use.',
      'Press Add secret, give it a name in capital letters and paste the key as its value.',
      'Ask the AI to use it by its name.',
      'Publish again, so your live site gets it.',
    ],
    example: 'Save WEATHER_API_KEY, then ask: “Show today’s weather on the home page. Use the secret WEATHER_API_KEY.”',
    tips: ['Never paste a key in the chat. Put it here and mention only its name.', 'A saved value can’t be shown again, so keep the original somewhere safe.', 'Names that start with VITE_ are public on purpose. Don’t use them for real secrets.'],
  }),
  advanced: guide({
    title: 'Advanced settings',
    overview: 'How much space your app uses, the server behind the preview, and the switches to pause or remove its cloud.',
    purpose: 'Check whether you are close to a limit, or solve a preview that won’t start.',
    steps: [
      'Compare the sizes with their limits.',
      'If the preview is stuck, press New sandbox to start a fresh one.',
      'Use Pause to stop all loading and saving for a while.',
      'Connect your own Supabase project only if you already work with one.',
    ],
    example: 'The preview shows nothing for minutes. Press New sandbox, and your saved project is loaded into a new one.',
    tips: ['Pause keeps all data. Remove deletes it for good, also for your live site.', 'A “sandbox” is just the small server that runs your app while you build.'],
  }),
  'own-supabase': guide({
    title: 'Your own Supabase project',
    overview: `Supabase is a separate database service. Connect your project and your app keeps its data there instead of in ${CLOUD}.`,
    purpose: `For people who already use Supabase or want the database in their own account. If you don’t know it, stay with ${CLOUD}.`,
    steps: [
      'In Supabase, open Project Settings, then API.',
      'Copy the project URL and the anon (publishable) key into the fields here.',
      `Add an access token if ${S} should make tables for you and show them here.`,
      'Press Test and connect.',
    ],
    example: 'Your agency keeps every client in Supabase. Connect the client’s project first, then ask the AI to add login and a notes table.',
    tips: ['The anon key may be public. Never paste the service_role key.', 'Tables marked “RLS off” can be read by anyone. Ask the AI to protect them.', `Disconnecting changes nothing in your Supabase project.`],
  }),

  // ---------------------------------------------------------------- more: the rest
  payments: guide({
    title: 'Payments',
    overview: 'Sell products in your app. Buyers pay on Stripe’s or Razorpay’s own page, and the money goes to your account there.',
    purpose: 'Take cards, UPI and more without building a checkout or keeping anyone’s card details.',
    steps: [
      'Turn payments on and choose Stripe or Razorpay.',
      'Add your test key and a product with its price.',
      'Press “Ask AI to sell them in the app”, send the message, and buy once with test details.',
      'Add your live key, switch the mode to Live and publish.',
    ],
    example: 'Sell an “Online yoga course” for ₹1,499. The buyer pays by UPI on Razorpay, and the order shows here as Paid.',
    tips: [
      'Test mode never moves real money. Live mode always does.',
      'The price is always taken from here, so nobody can change it in their browser.',
      'A new price counts for the next checkout only.',
    ],
  }),
  connectors: guide({
    title: 'Connectors',
    overview: 'Connect services you already use, such as Gmail, Slack or Google Sheets, so your app can work with them.',
    purpose: 'Send, save and look things up in your own tools without copying by hand.',
    steps: [
      'Search for the app and press Connect.',
      'Sign in on that service’s own page.',
      'Press Allow an action and choose exactly what your app may do, and who can start it.',
      'Ask the AI to use it.',
    ],
    example: 'Connect Google Sheets, allow “add a row”, and ask: “Add every booking to my sheet called Bookings.”',
    tips: [
      'Your app can only do what you allowed, and you can take it back at any time.',
      'When anyone may start an action, fix the recipient or sheet so it can’t be misused.',
      'Activity shows every call, and why one didn’t work. Your plan decides which connectors you can use.',
    ],
  }),
  seo: guide({
    title: 'SEO and AI search',
    overview: 'SEO is about being found. Here you decide how your site looks in Google and in shared links, and check that search engines can read it.',
    purpose: 'Get visitors without paying for ads, and look good when someone shares your link.',
    steps: [
      'Write a clear title and a description, or ask the AI to do it.',
      'Add a share image, which shows when your link is sent.',
      'Save, and publish again.',
      'Copy your sitemap address into Google Search Console, so Google finds your pages sooner.',
    ],
    example: 'Title: “Yoga classes in Pune | Green Leaf Studio”. Description: “Morning and evening classes for beginners. First class free.”',
    tips: ['Google cuts long titles. Stay under 60 characters, and under 160 for the description.', 'It can take days or weeks to appear in Google.', '“Hide from search engines” is good for a page you share only by link.'],
  }),
  git: guide({
    title: 'Git',
    overview: 'Git keeps every version of your code in a place of its own. Connect GitHub, and your project is copied there and kept the same on both sides.',
    purpose: 'A safe copy outside this app, a full history, and a way for developers to work with you.',
    steps: [
      'Press Connect and sign in to GitHub.',
      'Choose a name for the repository, which is the folder for your project. Private is the safe choice.',
      'Leave “Send changes by itself” on, so each change goes there.',
      'Press Sync now to bring in changes made on GitHub.',
    ],
    example: 'Your developer fixes something on GitHub. Press Sync now and it is in your project here.',
    tips: [
      'If one file changed in both places, you choose which version stays.',
      'Bringing in a repository you already have isn’t possible yet. Connecting makes a new one.',
      'Only want a copy? Download codebase needs no account.',
    ],
  }),

  // ---------------------------------------------------------------- AI connections
  ai: guide({
    title: 'Your AI',
    overview: `The AI is what writes your app. Here you see which one is in use, and connect your own account or key if your plan includes that.`,
    purpose: 'Build with the AI that fits you: ours with nothing to set up, or one you already pay for.',
    steps: [
      `To start at once, press Use on ${brand.aiName}.`,
      'To use your own, choose one card: an AI plan, ChatGPT through Codex, Google Antigravity or an API key.',
      'Sign in on that company’s own page, or paste your key.',
      'Choose a model. It is used from your next message on.',
    ],
    example: 'You already pay for ChatGPT Plus. Connect it under Codex, and your builds count toward that plan instead of your tokens.',
    tips: ['One connection is enough. You can switch at any time.', `${S} never sees the password of your AI account.`, 'If a connection stops working, disconnect it and connect it again.'],
  }),
  'ai-plan': guide({
    title: 'Connect your AI plan',
    overview: 'Use a Pro, Max, Team or Enterprise plan you already pay for to build here, without an API key.',
    purpose: 'Your builds count toward the plan you have, so there is nothing extra to pay per build.',
    steps: ['Press Connect your AI plan.', 'Open the sign-in page, sign in with your own account and approve.', 'Copy the code that page shows, paste it here and press Connect.', 'Choose a model.'],
    example: 'You use a Pro plan for writing. Connect it once and build your website with the same plan.',
    tips: ['The code works for about 15 minutes. If it has expired, start again.', 'One AI account belongs to one person here, so connect your own.', 'When your plan’s limit is reached, wait for it to reset or choose another AI.'],
  }),
  codex: guide({
    title: 'Codex with your ChatGPT plan',
    overview: 'Codex is OpenAI’s coding AI. If you have ChatGPT Plus, Pro, Business or Enterprise, you can build with it here.',
    purpose: 'Get more from a ChatGPT plan you already have.',
    steps: [
      'In ChatGPT, open Settings, then Security, and turn on device code sign-in.',
      'Press Connect your ChatGPT account.',
      'Open OpenAI’s sign-in page, sign in and type the code shown here.',
      'Wait a moment until it says Connected, then press Use Codex.',
    ],
    example: 'The page shows a code like ABCD-1234. Type it on OpenAI’s page, press approve and come back here.',
    tips: ['If the page refuses the code, device code sign-in is probably still off in ChatGPT.', 'Each ChatGPT account works with one account here.'],
  }),
  antigravity: guide({
    title: 'Google Antigravity',
    overview: 'Antigravity is Google’s coding AI. Connect any Google account of yours and build with it: free, or with more room on Google AI Pro or Ultra.',
    purpose: 'Build with Google’s models without an API key.',
    steps: [
      'Press Connect your Google account and open Google’s sign-in page.',
      'Sign in and approve.',
      'Copy the code Google shows, or the whole address of the page it opens.',
      'Paste it here and press Connect.',
    ],
    example: 'Google opens a page on antigravity.google. Copy its full address from the top of your browser and paste it here.',
    tips: [
      'If Google asks you to verify the account, do that first and then connect again.',
      'School and some business accounts aren’t allowed by Google yet. Try a personal Gmail.',
      'It can’t look at pictures. Use another AI for prompts with images.',
    ],
  }),
  'api-keys': guide({
    title: 'API keys',
    overview: 'An API key is a long password that lets this app use an AI company on your account. You pay that company for what you use.',
    purpose: 'Use a certain model, or pay only for what you build instead of a monthly plan.',
    steps: ['Choose a provider and press Get a key. Its website opens.', 'Make a key there and copy it.', 'Paste it here and press Save. It is checked first.', 'Pick one of its models in the model menu.'],
    example: 'Google AI Studio gives free Gemini keys. Make one, add it under Google AI Studio, and choose a Gemini model.',
    tips: [
      'Your key is kept only in this browser. On another computer, add it again.',
      'Treat a key like a password. Never put it in the chat or send it to anyone.',
      'Set a spending limit at the provider, so there are no surprises.',
    ],
  }),

  // ---------------------------------------------------------------- account
  account: guide({
    title: 'Account and security',
    overview: 'Your name, your password, the device you are signed in on and a list of recent sign-ins.',
    purpose: 'Keep your account yours, and notice if someone else tries to use it.',
    steps: ['Check that the device shown is the one you are using.', 'Look through Sign-in history for anything you don’t recognise.', 'If something looks wrong, change your password and press Sign out of all devices.'],
    example: 'You signed in on a friend’s laptop and forgot to sign out. Sign in on your own computer, and the laptop is signed out by itself.',
    tips: ['Your account works on one device at a time. That is on purpose.', 'A long password you use nowhere else protects you best.', 'Your email address can’t be changed here. Ask our team.'],
  }),
  billing: guide({
    title: 'Plan and billing',
    overview: 'Your plan, how many tokens you have used, and all payments with their GST invoices.',
    purpose: 'Know what you pay for, never stop in the middle of a project and have every invoice ready for your accountant.',
    steps: [
      'Look at the bars to see what you have used and when it starts again.',
      'To change plan, choose how often you pay and press Get.',
      'Pay on Razorpay’s own page. The plan starts right after.',
      'Add your GST number before you pay, so that it is on the invoice.',
    ],
    example: 'You are on Core and need your own AI and every connector. Choose Pro, pay, and both are open a moment later.',
    tips: ['Plans renew by themselves. You can cancel here at any time and keep the plan until it ends.', 'Paying yearly costs less per month.', 'Your projects stay safe, also without a plan.'],
  }),
  limits: guide({
    title: 'Usage limits',
    overview: 'How much of your tokens you have used in these hours, this week and this month, and when they start again.',
    purpose: 'See it coming before you reach a limit, so that you can plan your work or add tokens in time.',
    steps: ['Look at the small ring beside the model name: it shows the limit you are closest to.', 'Press it to see every limit as a bar.', 'If a bar is nearly full, add tokens or wait until it resets.'],
    example: 'The 5-hour bar says 92% and resets at 4:00 PM. You finish the contact page now and add the big new section after four.',
    tips: [
      'Blue means there is enough, amber means three quarters is used, and red means almost everything is.',
      'The hours and the week start with your first build, not at a fixed time.',
      'The numbers are brought up to date after every build.',
      'Builds with your own AI don’t use these tokens. Your provider shows its own limits.',
    ],
  }),
  tokens: guide({
    title: 'Tokens',
    overview: 'AI is measured in tokens: small pieces of text the AI reads and writes. Your plan gives you a number of them each month, and some plans also for every few hours and each week.',
    purpose: 'Extra tokens let you keep building after your plan’s own are used up.',
    steps: ['Check how many you have left under your plan.', 'Choose how many million to add.', 'Pay on Razorpay’s page. They are added right after.'],
    example: 'It is the 25th and your month is used up. Add 1 million tokens and carry on today.',
    tips: [
      'Your plan’s own tokens are always used first. Extra ones don’t expire.',
      'The bars under your plan show when each limit starts again.',
      'Clear, small requests use fewer tokens than big, vague ones.',
      'Builds with your own AI don’t use your tokens.',
    ],
  }),

  // ---------------------------------------------------------------- admin
  'admin-overview': guide({
    title: 'Admin overview',
    overview: 'The whole platform at a glance: how many people there are, who waits for you, and what other admins did last.',
    purpose: 'Start your day here. If nothing waits, you are done in ten seconds.',
    steps: ['Look at Pending approvals and press Approve or Reject.', 'Press any number to open the list behind it.', 'Read Recent admin activity to see what changed.'],
    example: 'Three people signed up last night. Approve the two you know, and open the third one to check their details first.',
    tips: ['New people can’t sign in until somebody approves them.', 'A person whose email isn’t verified may have mistyped it. You can help them from their account.'],
  }),
  'admin-users': guide({
    title: 'User management',
    overview: `Everyone with an account on ${S}, with their role, status and the AI they use. Open a person to change anything about their account.`,
    purpose: 'Approve, help, limit or remove people from one place.',
    steps: [
      'Search by name or email, or narrow the list with the filters.',
      'Press a person to open their account.',
      'Use Add user to make an account that is ready right away.',
      'Super Admins can press Switch to account to see and fix things as that customer.',
    ],
    example: 'A client says “my website won’t publish”. Press Switch to account, open their project and fix it, then go back to your own.',
    tips: ['Visits to a customer’s account are written in the audit log.', 'Suspend keeps everything and can be undone. Delete can’t.', 'Export CSV saves only the people your filters show.'],
  }),
  'admin-account': guide({
    title: 'A customer’s account',
    overview: 'Everything about one person: their plan, tokens, features, limits, projects, payments and sign-in help.',
    purpose: 'Give one customer something special, or solve their problem, without changing it for everyone.',
    steps: [
      'Choose a section: Plan & tokens, Features, Limits and so on.',
      'Change what you need. It counts right away.',
      'Press Undo beside a setting to let it follow their plan again.',
      'Look at Activity to see who changed what.',
    ],
    example: 'A good client on Core needs one Pro connector. Turn on “Every connector” for them only.',
    tips: ['Turning a feature off never deletes what they already made.', 'A lower limit deletes nothing either: they just can’t add more.', 'Overview shows what differs from their plan.'],
  }),
  'admin-trials': guide({
    title: 'Free trials',
    overview: `A free trial lets a customer use ${S} for a set time. This list shows who has one and how much time is left.`,
    purpose: 'Let people try before they buy, without having to remember when to end it.',
    steps: ['Press Give a free trial and choose the person.', 'Choose how long, and check the details.', 'Extend, shorten or end it from the list.', 'Press Mark paid when they have paid you another way.'],
    example: 'Give a new lead 7 days. On day 6, call them. If they need more time, press Extend.',
    tips: ['When a trial ends, the person can’t build any more, but their projects stay safe.', 'Giving a trial also approves an account that was waiting.', 'With plans on, a running trial works like the Core plan.'],
  }),
  'admin-plans': guide({
    title: 'Plans and payments',
    overview: 'Decide what each plan costs and includes, see who is on it, and connect the account the money goes to.',
    purpose: 'Sell your service without sending invoices by hand. Customers pay and renew by themselves.',
    steps: [
      'Connect Razorpay and save your GST details.',
      'Check each plan’s prices and tokens.',
      'Turn plans on. From then on each customer follows their plan.',
      'Tick people in the list to change their plan or give tokens.',
    ],
    example: 'A client pays you by bank transfer. Tick them, press Change plan, choose Pro and set the end date to one year from now.',
    tips: ['A new price is for new buyers. People already paying keep their old one.', 'Press a plan’s number of people to see who they are.', 'Give people a plan before you turn plans on, or they have to choose one before they can build.'],
  }),
  'admin-razorpay': guide({
    title: 'Razorpay',
    overview: 'Razorpay takes your customers’ payments by UPI, card and net banking. The money goes straight to your own Razorpay account.',
    purpose: 'Without it, nobody can buy a plan or tokens online.',
    steps: [
      'In Razorpay, make a live key and copy the Key ID and Key Secret here.',
      'Make up a webhook secret, a password of your own, and type it here as well.',
      'In Razorpay, under Webhooks, add the address shown here with the same secret and tick the events listed.',
      'Press Check and connect.',
    ],
    example: 'A customer’s yearly plan renews at night. Razorpay tells this address, and their plan continues without you doing anything.',
    tips: ['A webhook is a message Razorpay sends here when something is paid. Without it, renewals are noticed late.', 'Keys starting with rzp_test_ are for trying. Real customers need rzp_live_.', 'Automatic payments need Subscriptions switched on in Razorpay.'],
  }),
  'admin-ai': guide({
    title: 'AI setup',
    overview: 'The AI your workspace offers: your company AI, the free models, a shared key, and which models each role may use.',
    purpose: 'Control quality and cost in one place, so customers can simply build.',
    steps: [
      'Set up company AI first. It is what most customers use.',
      'Set limits, so that one person can’t use everything.',
      'Turn on Free AI if you want to offer free builds as well.',
      'Under Models by role, untick models people shouldn’t use.',
    ],
    example: 'A small agency keeps company AI on with a 5-hour limit, and leaves the rest as it is.',
    tips: ['What each customer gets is decided by their plan, under Plans & payments.', 'Changes count from the next build.'],
  }),
  'admin-company-ai': guide({
    title: `Company AI (${brand.aiName})`,
    overview: 'Your own AI for everyone in the workspace, on your company’s key. People need no key and no AI account. You pay the AI provider for what they use.',
    purpose: 'Give customers an AI that just works, with limits that keep your costs safe.',
    steps: [
      'Save your main key, and a backup key if you have one.',
      'Set the limits for each person, for every 5 hours and per month.',
      'Set a monthly spend stop for the whole company.',
      'Turn it on, and watch use and cost under People.',
    ],
    example: 'With 1M tokens for every 5 hours and 5M a month for each person, one busy customer can’t spend everyone’s share.',
    tips: [
      'The spend stop is your safety net: when it is reached, company AI stops for everyone until next month.',
      'Give one person more under People, instead of raising the limit for all.',
      'Pay-per-use lets chosen people go on after their limit, and adds it to what they owe you.',
    ],
  }),
  'admin-free-ai': guide({
    title: 'Free AI',
    overview: 'Lets everyone build a few times a day with free models from OpenRouter, on your company’s key.',
    purpose: 'Let people try the builder at no cost to you.',
    steps: ['Make a key at openrouter.ai and save it here.', 'Set how many free builds each person gets a day.', 'Press Turn on Free AI.'],
    example: '5 free builds a day is enough to try an idea and a few changes.',
    tips: ['Free models are slower and less capable. Tell customers it is for trying.', 'OpenRouter allows 50 free requests a day for all of you together, or 1,000 after you once buy $10 of credits.'],
  }),
  'admin-workspace-key': guide({
    title: 'Workspace AI key',
    overview: 'One Anthropic API key that the people you choose can build with, each with an optional monthly limit.',
    purpose: 'Give your own team, or a special client, stronger models without a key of their own.',
    steps: ['Paste an Anthropic API key and press Connect key.', 'Open a person in User management and allow them to use it.', 'Set how many builds a month they get, or leave it open.'],
    example: 'Your two designers get no limit, and a client on a special deal gets 50 builds a month.',
    tips: ['All these builds are billed to the owner of the key.', 'Nobody can read the key back, not even you. Press Test key to check it.', 'Counts start again on the 1st of each month.'],
  }),
  'admin-models': guide({
    title: 'Models by role',
    overview: 'A table of AI models and roles. A tick means people with that role can use that model.',
    purpose: 'Keep expensive or unsuitable models away from people who don’t need them.',
    steps: ['Find the model in the list.', 'Untick it under the role that shouldn’t have it.', 'Press Save changes.'],
    example: 'Untick the strongest model for customers, and keep it for your support team.',
    tips: ['Super Admins can always use every model.', 'Leave at least one model on for each role, or those people can’t build.'],
  }),
  'admin-own-ai': guide({
    title: 'Own AI plan rule',
    overview: 'When this is on, customers build only with an AI account or key of their own, and the shared server keys are closed to them.',
    purpose: 'Your AI bill stays yours. Each customer pays for their own AI.',
    steps: ['Turn the switch on.', 'Tell customers to open More, then AI, and connect their own.', 'Watch who has connected on the Overview.'],
    example: 'An agency with 200 customers turns this on, so nobody builds on the agency’s own keys.',
    tips: ['It changes who pays for AI, not what people can build.', 'One AI account belongs to one person. The same account can’t be shared by two.'],
  }),
  'admin-audit': guide({
    title: 'Security and audit log',
    overview: 'A list of what admins did to accounts and settings, with who, what and when. Nobody can change or delete lines here.',
    purpose: 'Answer “who changed this?” in seconds, and notice anything that shouldn’t have happened.',
    steps: ['Read from the top: the newest is first.', 'Look at Details for what it was before and after.', 'Use Older and Newer to go through the pages.'],
    example: 'A customer’s plan changed and nobody remembers why. Find the line, see which admin did it, and ask them.',
    tips: ['Visits to a customer’s account, and what was changed there, are written down too.', 'Keys are never shown here, only their last characters.'],
  }),
  'admin-hosting': guide({
    title: 'Hosting for published apps',
    overview: 'Connect one Vercel account, and every app your customers publish goes online there. You can also use a domain of your own for the addresses.',
    purpose: 'Customers press Publish and it works. They don’t need a hosting account.',
    steps: [
      'Make a token in Vercel under Account Settings, Tokens.',
      'Paste it here and connect.',
      'If you like, add a domain for addresses such as my-app.yourdomain.com.',
      'Add the record shown at your domain company, and press Check again.',
    ],
    example: 'With sites.yourdomain.com, a customer’s bakery opens at bakery.sites.yourdomain.com.',
    tips: [
      'Vercel’s free plan is for personal use only. Use a paid one for customers.',
      'Use a domain that isn’t used for anything else.',
      'Disconnecting keeps the sites online, but nobody can update them.',
    ],
  }),
} satisfies Record<string, Guide>;

export type GuideId = keyof typeof GUIDES;
