import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";
import nodemailer from "nodemailer";

export type SmtpConfig = {
  host: string;
  port: number;
  security: "starttls" | "ssl";
  username: string;
  password: string;
};

export type OutgoingMail = {
  from: { name: string; address: string };
  replyTo?: string;
  to: string[];
  subject: string;
  text: string;
  attachments?: { filename: string; content: Buffer }[];
};

/** Sends one message. Tests pass `memoryTransport()`; nothing real connects. */
export interface MailTransport {
  send(config: SmtpConfig, mail: OutgoingMail): Promise<void>;
}

/** Ports mail servers take submissions on. */
export const SMTP_PORTS = [25, 465, 587, 2525];

const internal = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  internal.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
] as const)
  internal.addSubnet(net, prefix, "ipv6");

function isInternal(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return internal.check(mapped, "ipv4");
  return internal.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

export class SmtpTargetError extends Error {
  constructor(
    message: string,
    readonly field: "host" | "port",
  ) {
    super(message);
  }
}

/**
 * The mailbox server comes from user input, so outside development it must
 * be a public address on a mail port: no localhost, private network or cloud
 * metadata targets (SSRF). Returns the address to connect to, so a DNS answer
 * cannot change between this check and the connection.
 */
export async function checkSmtpTarget(
  host: string,
  port: number,
  options: { allowInternal: boolean },
): Promise<string> {
  if (options.allowInternal) return host;
  if (!SMTP_PORTS.includes(port))
    throw new SmtpTargetError(
      `Use a mail port: ${SMTP_PORTS.join(", ")}.`,
      "port",
    );
  const name = host.toLowerCase();
  if (
    name === "localhost" ||
    /\.(localhost|local|internal|lan|home|corp)$/.test(name)
  )
    throw new SmtpTargetError("Use your mail provider's server name.", "host");
  const addresses = isIP(name)
    ? [{ address: name }]
    : await lookup(name, { all: true }).catch(() => {
        throw new SmtpTargetError("This server name wasn't found.", "host");
      });
  const first = addresses[0];
  if (!first || addresses.some((a) => isInternal(a.address)))
    throw new SmtpTargetError("Use your mail provider's server name.", "host");
  return first.address;
}

/** The real sender: one short SMTP connection per message, TLS always on. */
export function smtpTransport(options: {
  allowInternal: boolean;
}): MailTransport {
  return {
    async send(config, mail) {
      const address = await checkSmtpTarget(config.host, config.port, options);
      const transport = nodemailer.createTransport({
        host: address,
        port: config.port,
        secure: config.security === "ssl",
        requireTLS: config.security === "starttls",
        // Certificates are checked against the name the firm entered.
        tls: { servername: config.host },
        auth: { user: config.username, pass: config.password },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 30_000,
        logger: false,
        debug: false,
      });
      try {
        await transport.sendMail({
          from: mail.from,
          replyTo: mail.replyTo,
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          attachments: mail.attachments?.map((a) => ({
            filename: a.filename,
            content: a.content,
            contentType: "application/pdf",
          })),
        });
      } finally {
        transport.close();
      }
    },
  };
}

/** For tests: remembers each message; `fail` makes the next sends throw it. */
export function memoryTransport() {
  const sent: { config: SmtpConfig; mail: OutgoingMail }[] = [];
  const state: { fail?: { code?: string; responseCode?: number } } = {};
  const transport: MailTransport = {
    async send(config, mail) {
      if (state.fail)
        throw Object.assign(new Error("fake SMTP failure"), state.fail);
      sent.push({ config, mail });
    },
  };
  return { transport, sent, state };
}
