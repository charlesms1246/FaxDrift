/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_RELAYER_URL?: string;
  readonly VITE_CONTRACT?: string;
  readonly VITE_DEPLOY_BLOCK?: string;
  readonly VITE_RPC_URL?: string;
}
