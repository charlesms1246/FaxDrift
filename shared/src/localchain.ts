import { parseAbi, type Hex, type PublicClient } from "viem";

const domainAbi = parseAbi([
  "function eip712Domain() view returns (bytes1, string, string, uint256, address, bytes32, uint256[])",
]);

interface LocalPreset {
  kmsContractAddress: Hex;
  inputVerifierContractAddress: Hex;
}

/**
 * A local mock deployment may use different gateway-side addresses than the SDK's built-in preset,
 * so take them from the deployed verifiers. Only for local test chains: a public network keeps its
 * pinned preset and never trusts what an RPC says about these.
 */
export async function localFheChain<T extends LocalPreset>(client: PublicClient, preset: T) {
  const domain = (address: Hex) => client.readContract({ address, abi: domainAbi, functionName: "eip712Domain" });
  const [kms, input] = await Promise.all([domain(preset.kmsContractAddress), domain(preset.inputVerifierContractAddress)]);
  return {
    ...preset,
    gatewayChainId: Number(kms[3]),
    verifyingContractAddressDecryption: kms[4],
    verifyingContractAddressInputVerification: input[4],
  };
}
