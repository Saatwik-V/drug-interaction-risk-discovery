/**
 * Interactive questions for the bootstrap script. Hidden questions (passwords, connection strings)
 * do not echo what you type: the terminal is switched to raw mode and nothing is printed back.
 * Without a terminal (CI, a pipe) there is nothing to ask, so the caller gets `null`.
 */
import readline from 'readline';

export const canPrompt = (): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY);

export function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); }));
}

export function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let value = '';
    // Raw mode first, THEN the prompt: anything typed once the prompt is visible must not be echoed.
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    process.stdout.write(question);
    const finish = (result: () => void) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stdout.write('\n');
      result();
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish(() => resolve(value.trim()));
        if (ch === '\u0003') return finish(() => reject(new Error('Cancelled.')));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}
