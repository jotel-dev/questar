/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_STELLAR_RPC_URL?: string;
  readonly VITE_STELLAR_NETWORK_PASSPHRASE?: string;
  readonly VITE_QUESTAR_CONTRACT_ID?: string;
  readonly VITE_XLM_SAC_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
