import 'dotenv/config';
import { createVerifierApp } from './app.js';

const port = Number(process.env.PORT || 8787);
const host = '0.0.0.0';
const app = createVerifierApp();

app.listen(port, host, () => {
  console.log(`Questar verifier listening on http://${host}:${port}`);
});
