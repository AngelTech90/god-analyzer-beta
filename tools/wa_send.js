#!/usr/bin/env node
/**
 * wa_send — send a WhatsApp message to a chat by name, through the already
 * running Chrome CDP session (default port 9222).
 *
 *   node tools/wa_send.js --chat "Familia" --message "Llego en 10"
 *   node tools/wa_send.js --chat "Familia" --image foto.png --message "caption"
 *   node tools/wa_send.js --chat "Familia" --file recibo.pdf --as-document
 *   node tools/wa_send.js --chat "Familia" --extract-audio   # download voice notes
 *   node tools/wa_send.js --chat "Familia" --resolve        # list matches, send nothing
 *   node tools/wa_send.js --chat "Familia" -m "hola" --exact # require exact title
 *   node tools/wa_send.js --chat "Familia" -m "hola" --json  # machine-readable output
 *
 * Exit codes: 0 sent/resolved, 1 failure (no match, ambiguous, not delivered).
 */

const messenger = require('../src/skills/whatsappMessenger');

function parseArgs(argv) {
  const args = { port: messenger.DEFAULT_PORT, exact: false, resolve: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${a}`);
      return v;
    };
    if (a === '--chat' || a === '-c') args.chat = next();
    else if (a === '--message' || a === '-m') args.message = next();
    else if (a === '--image' || a === '--file' || a === '-i') args.file = next();
    else if (a === '--as-document') args.as = 'document';
    else if (a === '--as-photo') args.as = 'photo';
    else if (a === '--port' || a === '-p') args.port = Number(next());
    else if (a === '--exact') args.exact = true;
    else if (a === '--extract-audio' || a === '--audios') args.extractAudio = true;
    else if (a === '--out') args.out = next();
    else if (a === '--limit') args.limit = Number(next());
    else if (a === '--max-scrolls') args.maxScrolls = Number(next());
    else if (a === '--resolve' || a === '--list') args.resolve = true;
    else if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

const USAGE = `wa_send — send a WhatsApp Web message by chat name

  --chat, -c <name>      chat or group name (required)
  --message, -m <text>   message text, or the caption when --image is used
  --image, --file, -i    file to send; sent as a photo by default
  --as-document          send the file uncompressed, as a document
  --as-photo             send the file inline as a photo (default)
  --extract-audio        download the chat's voice notes (no message is sent)
  --out <dir>            output directory for --extract-audio (default wa_media)
  --limit <n>            stop after n voice notes
  --max-scrolls <n>      how far up the history to walk (default 40)
  --resolve, --list      show matching chats and exit without sending
  --exact                refuse prefix/substring matches
  --port, -p <n>         Chrome CDP port (default ${messenger.DEFAULT_PORT})
  --json                 machine-readable output
`;

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(1);
  }

  if (args.help || !args.chat || (!args.resolve && !args.extractAudio && !args.message && !args.file)) {
    console.error(USAGE);
    process.exit(args.help ? 0 : 1);
  }

  const out = (obj, text) => {
    if (args.json) console.log(JSON.stringify(obj));
    else console.log(text);
  };

  let browser;
  try {
    const session = await messenger.connect(args.port);
    browser = session.browser;
    const page = session.page;

    if (args.resolve) {
      const candidates = await messenger.resolveChats(page, args.chat);
      out(
        { ok: candidates.length > 0, action: 'resolve', query: args.chat, candidates },
        candidates.length
          ? `Matches for "${args.chat}":\n` +
            candidates.map((c) => `  - ${c.title} (${['exact', 'prefix', 'substring'][c.rank]})`).join('\n')
          : `No chat matches "${args.chat}".`
      );
      await messenger.disconnect(browser);
      process.exit(candidates.length ? 0 : 1);
    }

    if (args.extractAudio) {
      const report = await messenger.extractAudios(page, args.chat, {
        outDir: args.out || 'wa_media',
        limit: args.limit || Infinity,
        maxScrolls: args.maxScrolls || 40,
        allowPartial: !args.exact,
        onProgress: args.json
          ? null
          : (a, n) =>
              console.log(
                a.saved
                  ? `  [${n}] ${a.duration || '?'} ${a.outgoing ? 'out' : 'in '} -> ${a.saved}`
                  : `  [${n}] ${a.duration || '?'} skipped: ${a.error}`
              )
      });
      const saved = report.audios.filter((a) => a.saved);
      // "Nothing new" is a successful incremental run, not a failure; only a
      // real download error is.
      const failed = report.audios.filter((a) => !a.saved && a.error !== 'already downloaded');
      const skipped = report.audios.length - saved.length;
      out(
        { ok: failed.length === 0, action: 'extract-audio', ...report, savedCount: saved.length, failedCount: failed.length },
        `Downloaded ${saved.length} voice note(s) from "${report.chat}" into ${report.dir}` +
          (skipped ? ` (${skipped} skipped, ${failed.length} failed)` : '') +
          (report.reachedTop
            ? `\nReached the top of the history after ${report.passes} pass(es): nothing older remains.`
            : `\nStopped at --max-scrolls after ${report.passes} pass(es); older voice notes may remain. Re-run with a higher --max-scrolls.`)
      );
      await messenger.disconnect(browser);
      process.exit(failed.length === 0 ? 0 : 1);
    }

    const action = args.file ? 'send-file' : 'send';
    const result = args.file
      ? await messenger.sendAttachment(page, args.chat, args.file, {
          caption: args.message || '',
          as: args.as || 'photo',
          allowPartial: !args.exact
        })
      : await messenger.sendMessage(page, args.chat, args.message, { allowPartial: !args.exact });

    if (!result.delivered) {
      out(
        { ok: false, action, ...result, error: 'send not confirmed in chat' },
        `Opened "${result.chat}" and submitted the ${args.file ? 'file' : 'message'}, but no new message appeared. Check WhatsApp before resending.`
      );
      await messenger.disconnect(browser);
      process.exit(1);
    }

    out(
      { ok: true, action, ...result },
      args.file
        ? `Sent ${result.as === 'document' ? 'document' : 'photo'} to "${result.chat}" (${result.matched} match).`
        : `Sent to "${result.chat}" (${result.matched} match).`
    );
    await messenger.disconnect(browser);
    process.exit(0);
  } catch (err) {
    if (args.json) console.log(JSON.stringify({ ok: false, error: err.message }));
    else console.error(`Failed: ${err.message}`);
    await messenger.disconnect(browser);
    process.exit(1);
  }
}

main();
