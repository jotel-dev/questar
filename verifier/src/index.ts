import 'dotenv/config';
import { createVerifierApp } from './app.js';

const port = Number(process.env.PORT || 8787);
const app = createVerifierApp();

app.listen(port, () => {
  console.log(`Questar verifier listening on http://localhost:${port}`);
});
