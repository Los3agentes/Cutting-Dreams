// How to connect cuttingfloor from each agent, one entry per app. The /connect page, its
// Markdown twin and the home page's Connect box all read this list, so a change to an app's
// steps lands everywhere at once. Steps were checked on each vendor's own docs on 1 November 2026;
// where a vendor doesn't say which plans can add a server, the entry doesn't either.
//
// Logos: every app shows as a text wordmark in the same logo slot until its owner approves a
// mark. To use an approved SVG, put it in public/logos/ and set `logo` to its path.

/** Where the server answers: MCP at /mcp, the same tools as plain HTTP at /v1/<tool>. */
export const API_URL = 'https://api.cuttingfloor.ai';
export const MCP_URL = `${API_URL}/mcp`;

/** OpenAI's help page on custom MCP servers in ChatGPT, and what it says about plans. */
export const CHATGPT_HELP =
  'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt';
/**
 * Why an app can see cuttingfloor's tools before you sign in, and why you still must. The MCP
 * standard lets a server say what it offers first; the list is the same for everyone and does nothing.
 */
export const SIGN_IN_REQUIRED =
  'Sign-in is required. Before you sign in, an app can see cuttingfloor’s list of tools, as the MCP standard allows, so Claude may say the server didn’t ask for sign-in. Every tool needs your cuttingfloor sign-in (OAuth): nothing is edited, made or exported without it.';

export const CHATGPT_PLANS =
  'Who can add it: ChatGPT Plus, Pro, Business, Enterprise and Edu, on the web. Not the free plan. No developer mode needed. On a Business, Enterprise or Edu workspace, an admin first allows custom MCP servers for the workspace.';

/** When the steps below were last checked against each vendor's docs. */
export const CLIENTS_CHECKED = '2026-11-21';

export type Snippet = {
  /** What it is, in a few words: "Run in a terminal", "~/.cursor/mcp.json". */
  label: string;
  code: string;
};

/** A screenshot of the app's own screen for one step, the control to use boxed in the key green. */
export type Shot = { src: string; alt: string; width: number; height: number };

export type Client = {
  /** The page anchor: /connect#claude-code. */
  slug: string;
  name: string;
  /** An approved logo, e.g. '/logos/cursor.svg'. Unset shows the name as a wordmark. */
  logo?: string;
  /** Ours, so it leads, in the accent. */
  ours?: boolean;
  /** Where it runs, in a few words. */
  where: string;
  /** The steps, in order, as the app labels its own buttons. */
  steps: string[];
  /** Things to paste. The first is the main one. */
  snippets: Snippet[];
  /** Plans, admin settings and limits the vendor documents. */
  notes?: string[];
  /** A one-click install link, where the app has one. */
  install?: { label: string; href: string };
  /** The vendor's own setup page. */
  docs?: string;
  /** The link's words, when it isn't a help page. */
  docsLabel?: string;
  /** Added only on a computer: phone visitors get a way forward instead (Kazi, or send it later). */
  computerOnly?: boolean;
  /** The home page's Connect box: one line of how, and the one thing to copy. */
  home?: { how: string; line: string };
  /**
   * A desktop or terminal app that finishes sign-in on the person's own computer, so the sign-in
   * page warns about it before Allow access. Its setup says so first, with a link to
   * ALLOW_ACCESS. Apps added on the web never see the warning and never show the note.
   */
  localSignIn?: boolean;
  /** Screenshots by the index of the step they show. */
  shots?: Record<number, Shot>;
};

/** The screenshot for one of an app's steps, if it has one. */
export const stepShot = (c: Client, step: string): Shot | undefined =>
  c.shots?.[c.steps.indexOf(step)];

/** An app's steps as a Markdown list, each screenshot linked under its step (absolute, from `site`). */
export const stepsMarkdown = (c: Client, site: string): string[] =>
  c.steps.map((s, i) => {
    const shot = stepShot(c, s);
    return `${i + 1}. ${s}${shot ? `\n\n   ![${shot.alt}](${site}${shot.src})` : ''}`;
  });

/** The page that explains the sign-in page's warning about an app on your computer. */
export const ALLOW_ACCESS = '/sign-in-warning';

/** What the sign-in page shows an app that finishes sign-in on your computer, and what to click. */
export const allowAccessNote = (name: string) =>
  `${name} signs in through localhost on your computer, so the sign-in page shows a yellow warning before it sends you back to ${name}. Click Allow access to finish connecting.`;

/** Where the MCP spec asks sign-in pages to warn about a localhost return address. */
export const LOCALHOST_SPEC =
  'https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization#localhost-redirect-uri-risks';

/** The warning as a new Codex user sees it (2026-11-17), shown beside the note. */
export const ALLOW_ACCESS_SHOT = {
  src: '/sign-in/allow-access-codex.png',
  width: 936,
  height: 1634,
  alt: 'The sign-in page for Codex: what it can access, a yellow box saying the redirect points to an unverified application running on your machine, and the Allow access button.',
};

const json = (v: unknown) => JSON.stringify(v, null, 2);

const cursorConfig = btoa(JSON.stringify({ url: MCP_URL }));

/** How the video gets in, said at the end of every app's steps. */
export const VIDEO_IN_CHAT = 'Attach your video in the chat. ChatGPT hands it to cuttingfloor.';
export const VIDEO_IN_LINK =
  'Your AI gives you a link to send the video from your phone or computer.';

const APPS: Client[] = [
  {
    slug: 'kazi',
    name: 'Kazi',
    ours: true,
    where: 'Web, phone, text and meetings',
    steps: [
      'Open Kazi at app.apifunnel.ai.',
      'Ask Kazi: “Connect the cuttingfloor MCP server at https://api.cuttingfloor.ai/mcp”.',
      'Sign in when the cuttingfloor page opens. Kazi can now edit.',
      'If Kazi doesn’t connect it, open Servers, add your own server, paste the address and choose Connect.',
    ],
    snippets: [
      { label: 'Say to Kazi', code: `Connect the cuttingfloor MCP server at ${MCP_URL}` },
      { label: 'Server address', code: MCP_URL },
    ],
    docs: 'https://kazi.apifunnel.ai',
    docsLabel: 'About Kazi',
    home: {
      how: 'In Kazi (app.apifunnel.ai), ask it to connect the cuttingfloor MCP server at this address, then sign in.',
      line: MCP_URL,
    },
  },
  {
    slug: 'claude',
    computerOnly: true,
    name: 'Claude',
    where: 'claude.ai on the web and the desktop app',
    // Ken's own screens, 6 December 2026.
    steps: [
      'On claude.ai, open Plugins (claude.ai/plugins) and click Add, top right.',
      'Choose Add custom connector.',
      `Paste ${MCP_URL} as the Server URL and click Continue.`,
      'Claude picks No sign-in (Detected). Open Sign-in method and choose OAuth instead.',
      'Claude then says the server didn’t ask for sign-in. That’s expected: cuttingfloor asks when a tool is used. Under Other options, click … and turn on Sign in when needed. Keep Claude’s OAuth client (CIMD) and click Add.',
      'cuttingfloor now shows under Your plugins, Active.',
      'In a chat, ask for an edit. The first time, Claude asks you to sign in to cuttingfloor.',
      'If Claude doesn’t use it, click + in the chat, then Connectors, and check cuttingfloor is on.',
    ],
    shots: {
      0: {
        src: '/connect/claude/1-add.webp',
        alt: 'The top right of claude.ai Plugins, with the Add button highlighted',
        width: 936,
        height: 240,
      },
      1: {
        src: '/connect/claude/2-custom-connector.webp',
        alt: 'The Add menu with Add custom connector highlighted',
        width: 830,
        height: 748,
      },
      2: {
        src: '/connect/claude/3-server-url.webp',
        alt: 'Add custom connector, with the cuttingfloor address in Server URL and Continue highlighted',
        width: 1400,
        height: 685,
      },
      3: {
        src: '/connect/claude/4-oauth.webp',
        alt: 'The Sign-in method list, set to No sign-in (Detected), with OAuth highlighted',
        width: 1400,
        height: 776,
      },
      4: {
        src: '/connect/claude/5-other-options.webp',
        alt: 'Sign-in method set to OAuth, and the … button under Other options highlighted, where Sign in when needed is',
        width: 1400,
        height: 823,
      },
      5: {
        src: '/connect/claude/6-added.webp',
        alt: 'Your plugins on claude.ai, with CuttingfloorAI listed as Active',
        width: 1400,
        height: 351,
      },
    },
    snippets: [{ label: 'The address to paste', code: MCP_URL }],
    notes: [
      SIGN_IN_REQUIRED,
      'Works on Free, Pro, Max, Ultra, Team and Enterprise. Free accounts get one custom connector.',
      'On Team and Enterprise, an owner adds it first under Organization settings → Connectors → Add → Custom → Web. Then each person clicks Connect under Customize → Connectors.',
      'The Claude phone apps use connectors you added on the web, but can’t add them.',
    ],
    docs: 'https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp',
    home: {
      how: 'Plugins → Add → Add custom connector. Paste the address, choose OAuth, and turn on Sign in when needed.',
      line: MCP_URL,
    },
  },
  {
    slug: 'claude-cowork',
    computerOnly: true,
    name: 'Claude Cowork',
    where: 'The Claude desktop app, web and Chrome',
    steps: [
      'Add cuttingfloor as a connector in Claude, as above. Cowork uses the same connectors as your Claude account.',
      'Start a Cowork task and ask for the edit. It calls cuttingfloor’s tools as it works.',
    ],
    snippets: [{ label: 'The address to paste', code: MCP_URL }],
    notes: [
      'Cowork is on Pro, Max, Ultra, Team and Enterprise.',
      'On Team and Enterprise, Cowork asks you to approve each step that changes something, unless an admin turns on “Allow ‘Always allow’ for connector tools”.',
    ],
    docs: 'https://support.claude.com/en/articles/13455879-use-claude-cowork-on-team-and-enterprise-plans',
  },
  {
    slug: 'claude-code',
    name: 'Claude Code',
    where: 'Terminal',
    localSignIn: true,
    steps: [
      'Run the command below.',
      'Inside Claude Code, type /mcp and sign in on the page that opens.',
    ],
    snippets: [
      {
        label: 'Run in a terminal',
        code: `claude mcp add --transport http cuttingfloor ${MCP_URL}`,
      },
      {
        label: 'For everyone on a project (.mcp.json)',
        code: json({ mcpServers: { cuttingfloor: { type: 'http', url: MCP_URL } } }),
      },
    ],
    notes: [
      'Add --scope project to share it through the project’s .mcp.json, or --scope user for all your projects.',
    ],
    docs: 'https://code.claude.com/docs/en/mcp',
    home: {
      how: 'Run this, then /mcp to sign in.',
      line: `claude mcp add --transport http cuttingfloor ${MCP_URL}`,
    },
  },
  {
    slug: 'chatgpt',
    computerOnly: true,
    name: 'ChatGPT',
    where: 'chatgpt.com (add it on the web)',
    // Walked on chatgpt.com on 6 December 2026.
    steps: [
      'On chatgpt.com in a browser, open Plugins (chatgpt.com/plugins) and click Add, top right.',
      'Choose Add custom MCP server.',
      `Name it cuttingfloor and paste ${MCP_URL} as the Server URL. Authentication is already OAuth: leave it.`,
      'Tick I understand and want to continue, then click Create as a plugin.',
      'Click Continue to cuttingfloor, sign in on the cuttingfloor page that opens, and click Allow access.',
      'In a chat, type @ and choose cuttingfloor, then say what you want.',
    ],
    shots: {
      0: {
        src: '/connect/chatgpt/1-add.webp',
        alt: 'The top of chatgpt.com Plugins, with the Add button highlighted',
        width: 660,
        height: 130,
      },
      1: {
        src: '/connect/chatgpt/2-custom-mcp-server.webp',
        alt: 'The Add menu with Add custom MCP server highlighted',
        width: 420,
        height: 165,
      },
      2: {
        src: '/connect/chatgpt/3-form.webp',
        alt: 'Add custom MCP server, with Name cuttingfloor, the cuttingfloor Server URL and Authentication OAuth highlighted',
        width: 492,
        height: 624,
      },
      3: {
        src: '/connect/chatgpt/4-create.webp',
        alt: 'I understand and want to continue ticked, and Create as a plugin highlighted',
        width: 492,
        height: 624,
      },
      4: {
        src: '/connect/chatgpt/5-continue.webp',
        alt: 'The cuttingfloor card with Continue to cuttingfloor highlighted',
        width: 292,
        height: 216,
      },
      5: {
        src: '/connect/chatgpt/7-at-mention.webp',
        alt: 'A ChatGPT chat with @cutt typed and cuttingfloor highlighted in the list',
        width: 656,
        height: 160,
      },
    },
    snippets: [{ label: 'The Server URL', code: MCP_URL }],
    notes: [
      SIGN_IN_REQUIRED,
      CHATGPT_PLANS,
      'On Business, only admins and owners can add a custom MCP server. On Enterprise and Edu, admins and owners can, and an admin can let other members. If Add custom MCP server isn’t under Add, ask your workspace admin to allow custom MCP servers.',
      'Add it on chatgpt.com in a browser: OpenAI’s help page says custom MCP servers are web only.',
    ],
    docs: CHATGPT_HELP,
    home: {
      how: 'chatgpt.com/plugins → Add → Add custom MCP server. Paste the address (Authentication is already OAuth), then Create as a plugin.',
      line: MCP_URL,
    },
  },
  {
    slug: 'chatgpt-work',
    computerOnly: true,
    name: 'ChatGPT Work',
    where: 'ChatGPT on the web and the desktop app',
    steps: [
      'Add cuttingfloor as a plugin in ChatGPT, as above.',
      'Start a Work task and type @cuttingfloor with the edit you want.',
    ],
    snippets: [
      {
        label: 'In a Work task',
        code: '@cuttingfloor cut this into a 30-second vertical clip with captions',
      },
    ],
    notes: ['Workspace admins choose which plugins Work can use.'],
    docs: 'https://learn.chatgpt.com/docs/get-started-with-work',
  },
  {
    slug: 'codex',
    name: 'Codex',
    where: 'CLI, IDE extension and the ChatGPT desktop app',
    localSignIn: true,
    steps: [
      'Run the first command below to add cuttingfloor.',
      'Run codex mcp login cuttingfloor and sign in in your browser.',
      'In the IDE extension: gear menu → MCP servers → add, then Restart extension.',
      'In the desktop app: Settings → MCP servers → Add server, choose Streamable HTTP, paste the address, Save and Restart, then click Authenticate.',
    ],
    snippets: [
      {
        label: 'Run in a terminal',
        code: `codex mcp add cuttingfloor --url ${MCP_URL}\ncodex mcp login cuttingfloor`,
      },
      {
        label: '~/.codex/config.toml',
        code: `[mcp_servers.cuttingfloor]\nurl = "${MCP_URL}"`,
      },
    ],
    notes: [
      'The CLI, the IDE extension and the desktop app share ~/.codex/config.toml, so adding it once covers all three.',
    ],
    docs: 'https://learn.chatgpt.com/docs/extend/mcp',
    home: {
      how: 'Run this in a terminal. It adds cuttingfloor and opens the sign-in.',
      line: `codex mcp add cuttingfloor --url ${MCP_URL} && codex mcp login cuttingfloor`,
    },
  },
  {
    slug: 'cursor',
    localSignIn: true,
    name: 'Cursor',
    where: 'Desktop editor',
    steps: [
      'Click Add to Cursor below, or paste the config into ~/.cursor/mcp.json (or .cursor/mcp.json in a project).',
      'Cursor opens the sign-in the first time it uses a tool.',
    ],
    snippets: [
      {
        label: '~/.cursor/mcp.json',
        code: json({ mcpServers: { cuttingfloor: { url: MCP_URL } } }),
      },
    ],
    install: {
      label: 'Add to Cursor',
      href: `cursor://anysphere.cursor-deeplink/mcp/install?name=cuttingfloor&config=${encodeURIComponent(cursorConfig)}`,
    },
    notes: ['Team admins can share it with everyone under Dashboard → Plugins & MCPs.'],
    docs: 'https://cursor.com/docs/context/mcp',
    home: {
      how: 'Add to ~/.cursor/mcp.json. Cursor opens the sign-in when you first use it.',
      line: `{ "mcpServers": { "cuttingfloor": { "url": "${MCP_URL}" } } }`,
    },
  },
  {
    slug: 'vs-code',
    localSignIn: true,
    name: 'VS Code / GitHub Copilot',
    where: 'VS Code with Copilot',
    steps: [
      'Open the Command Palette and run MCP: Add Server.',
      'Choose HTTP, paste the address, name it cuttingfloor and pick Global.',
      'Start it and sign in when VS Code asks.',
    ],
    snippets: [
      {
        label: 'Or run in a terminal',
        code: `code --add-mcp '${JSON.stringify({ name: 'cuttingfloor', type: 'http', url: MCP_URL })}'`,
      },
      {
        label: '.vscode/mcp.json',
        code: json({ servers: { cuttingfloor: { type: 'http', url: MCP_URL } } }),
      },
    ],
    notes: [
      'On Copilot Business and Enterprise, an admin has to turn on MCP servers in Copilot first (Settings → Copilot → Policies).',
    ],
    docs: 'https://code.visualstudio.com/docs/copilot/customization/mcp-servers',
  },
  {
    slug: 'antigravity',
    localSignIn: true,
    name: 'Antigravity CLI (Gemini)',
    where: 'Terminal and the Antigravity editor',
    steps: [
      'Add cuttingfloor to ~/.gemini/config/mcp_config.json (or .agents/mcp_config.json in a project).',
      'Run /mcp to check it’s there, and sign in when asked.',
      'In the Antigravity editor: … → MCP Servers → Manage MCP Servers → View raw config, and add the same lines.',
    ],
    snippets: [
      {
        label: '~/.gemini/config/mcp_config.json',
        code: json({ mcpServers: { cuttingfloor: { serverUrl: MCP_URL } } }),
      },
    ],
    notes: ['Antigravity CLI replaced Gemini CLI in June 2026. It uses serverUrl, not httpUrl.'],
    docs: 'https://antigravity.google/docs/mcp?tab=cli',
  },
  {
    slug: 'zed',
    localSignIn: true,
    name: 'Zed',
    where: 'Desktop editor',
    steps: [
      'Open Settings → AI → MCP Servers → Add Server → Add Remote Server, and paste the address.',
      'Or add the lines below to your settings.json.',
      'Zed opens the sign-in for you.',
    ],
    snippets: [
      {
        label: 'settings.json',
        code: json({ context_servers: { cuttingfloor: { url: MCP_URL } } }),
      },
    ],
    docs: 'https://zed.dev/docs/ai/mcp',
  },
  {
    slug: 'goose',
    localSignIn: true,
    name: 'Goose',
    where: 'Desktop app and CLI',
    steps: [
      'Click Add to Goose below, or in the desktop app open Extensions → Add custom extension.',
      'In the CLI, run goose configure → Add Extension → Remote Extension (Streamable HTTP), and paste the address.',
      'Goose opens the sign-in for you.',
    ],
    snippets: [
      {
        label: '~/.config/goose/config.yaml',
        code: [
          'extensions:',
          '  cuttingfloor:',
          '    name: cuttingfloor',
          '    type: streamable_http',
          `    uri: ${MCP_URL}`,
          '    enabled: true',
          '    timeout: 300',
        ].join('\n'),
      },
    ],
    install: {
      label: 'Add to Goose',
      href: `goose://extension?url=${encodeURIComponent(MCP_URL)}&type=streamable_http&id=cuttingfloor&name=cuttingfloor&description=${encodeURIComponent('Headless video editor')}`,
    },
    docs: 'https://goose-docs.ai/docs/getting-started/using-extensions',
  },
  {
    slug: 'any',
    name: 'Any MCP client',
    where: 'Anything that takes a remote MCP server',
    steps: [
      `Add a remote server at ${MCP_URL}. It speaks Streamable HTTP.`,
      'Your app opens the cuttingfloor sign-in page (OAuth). Sign in, and it’s connected.',
      'For a script with no browser, make a key on your account page (it starts with cf_) and send it as a header instead.',
      `Code that doesn’t speak MCP calls the same tools as plain HTTP with the same key: POST ${API_URL}/v1/<tool>, every tool described at ${API_URL}/openapi.json.`,
    ],
    snippets: [
      {
        label: 'Most apps (mcpServers)',
        code: json({ mcpServers: { cuttingfloor: { url: MCP_URL } } }),
      },
      {
        label: 'A script, with a key from your account page',
        code: json({
          mcpServers: {
            cuttingfloor: { url: MCP_URL, headers: { Authorization: 'Bearer cf_…' } },
          },
        }),
      },
      {
        label: 'Plain HTTP, with the same key',
        code: `curl ${API_URL}/v1/timeline.create \\
  -H 'Authorization: Bearer cf_…' -H 'Content-Type: application/json' \\
  -d '{"name": "First edit", "sequence": {"width": 1080, "height": 1920, "fps": {"num": 30, "den": 1}}}'`,
      },
    ],
  },
];

/** Every app, its steps ending with how the video gets in. */
export const CLIENTS: Client[] = APPS.map((c) => ({
  ...c,
  steps: [...c.steps, c.slug.startsWith('chatgpt') ? VIDEO_IN_CHAT : VIDEO_IN_LINK],
}));

/** The ones on the home page's Connect box, in order. */
export const HOME_CLIENTS = CLIENTS.filter(
  (c): c is Client & { home: NonNullable<Client['home']> } => c.home !== undefined,
);
