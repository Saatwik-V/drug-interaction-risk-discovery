/** Loads ./.env.local for scripts and tests. Variables already in the environment win (CI sets them directly). */
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true });
