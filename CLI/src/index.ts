// index.ts (交互式版)
// Node >= 18 推荐
import 'dotenv/config';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { encodeFunctionData } from 'viem';
import { parseUnits } from 'viem';
import type { Address } from 'viem';
import { formatEther } from 'viem';
import readline from 'readline/promises';
import { stdin as input, stdout as output } from 'process';




const rl = readline.createInterface({ input, output });

async function ask(prompt: string, defaultVal?: string) {
  const p = defaultVal ? `${prompt} (${defaultVal}): ` : `${prompt}: `;
  const answer = await rl.question(p);
  if (answer.trim() === '' && defaultVal !== undefined) return defaultVal;
  return answer.trim();
}

async function main() {
  const RPC_URL = process.env.SEPOLIA_RPC_URL;
  if (!RPC_URL) {
    console.error('请在 .env 中设置 SEPOLIA_RPC_URL（Infura/Alchemy 等）。');
    process.exit(1);
  }

  // 1. 私钥：优先 env，否则生成
  let privateKey = process.env.PRIVATE_KEY ;
  if (!privateKey) {
    const gen = await ask('未提供 PRIVATE_KEY，是否现在生成一个临时私钥? (y/n)', 'y');
    if (gen.toLowerCase() !== 'y') {
      console.log('请在 .env 中设置 PRIVATE_KEY 后再运行。');
      process.exit(0);
    }
    privateKey = generatePrivateKey();
    console.log('已生成私钥（仅测试用，请务必保存）：');
    console.log(privateKey);
  }

  // 2. 建立账户与客户端
  if (!privateKey.startsWith('0x')) {
    privateKey = '0x' + privateKey;
  }
  const account = privateKeyToAccount(privateKey as `0x${string}`);
  const publicClient = createPublicClient({
    chain: sepolia,
    transport: http(RPC_URL)
  });
  const walletClient = createWalletClient({
    chain: sepolia,
    transport: http(RPC_URL)
  });

  console.log('使用账户地址:', account.address);

  // 3. 检查 ETH 余额
  const ethBalance = await publicClient.getBalance({ address: account.address });
  console.log('当前 ETH 余额:', formatEther(ethBalance), 'ETH');

  // 4. 询问用户 token 合约地址（可从 .env 或交互输入）
  let tokenAddress = process.env.TOKEN_ADDRESS;
  tokenAddress = (await ask('输入 ERC20 token 合约地址（0x...），或回车使用 env 中的值', tokenAddress ?? '')).trim();
  if (!tokenAddress) {
    console.error('必须提供 token 合约地址（例如在 Sepolia 上的测试代币地址）。');
    process.exit(1);
  }

  // 5. 读取 token decimals（通过链上调用）
  const erc20Abi = [
    {
      name: 'decimals',
      type: 'function',
      stateMutability: 'view',
      inputs: [],
      outputs: [{ type: 'uint8' }]
    },
    {
      name: 'transfer',
      type: 'function',
      stateMutability: 'nonpayable',
      inputs: [
        { type: 'address', name: 'to' },
        { type: 'uint256', name: 'value' }
      ],
      outputs: [{ type: 'bool' }]
    }
  ];

  // 读取 decimals（try/catch）
  let tokenDecimals = 18;
  try {
    // publicClient.readContract is another helper, but we can call directly
    const decimalsRaw = await publicClient.readContract({
      address: tokenAddress as Address,
      abi: erc20Abi,
      functionName: 'decimals',
      args: []
    });
    // decimalsRaw is numberish
    tokenDecimals = Number(decimalsRaw);
    console.log('代币 decimals:', tokenDecimals);
  } catch (e) {
    console.warn('无法从链上读取 decimals，默认使用 18（你也可以手动输入）。');
    const ans = await ask('请输入 token decimals（回车使用 18）', '18');
    tokenDecimals = Number(ans || '18');
  }

  // 6. 接收者地址 与 数量 由用户输入
  const toAddress = await ask('请输入接收者地址 (0x...)');
  if (!toAddress) {
    console.error('接收者地址不能为空');
    process.exit(1);
  }
  const amountHuman = await ask(`请输入要转的 token 数量（小数可输入），如 1.25`);
  if (!amountHuman) {
    console.error('必须输入转账数量');
    process.exit(1);
  }

  // 7. 把 human-readable 转为原子单位（BigInt）
  let amountAsBigInt: bigint;
  try {
    amountAsBigInt = parseUnits(amountHuman, tokenDecimals);
  } catch (e) {
    // fallback: 手动转换（不推荐）
    amountAsBigInt = BigInt(Math.floor(Number(amountHuman) * 10 ** tokenDecimals));
  }
  console.log('将转账数量转换为最小单位（wei-like）:', amountAsBigInt.toString());

  // 8. 构建 calldata
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [toAddress as Address, amountAsBigInt]
  });
  console.log('构建 calldata:', data);

  // 9. 估算 gas limit
  const gasEstimate = await publicClient.estimateGas({
    to: tokenAddress as Address,
    account: account.address,
    data,
    value: 0n
  });
  console.log('估算 gasLimit:', gasEstimate.toString());

  // 10. 检查账户 ETH 是否足够支付 gas（用估算的 maxFeePerGas）
  const fees = await publicClient.estimateFeesPerGas();
  const maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? 0n;
  const maxFeePerGas = fees.maxFeePerGas ?? (maxPriorityFeePerGas + 2n * 10n ** 9n); // fallback
  console.log('估算 maxPriorityFeePerGas:', maxPriorityFeePerGas.toString());
  console.log('估算 maxFeePerGas:', maxFeePerGas.toString());

  // 估算需要的 ETH ≈ gasEstimate * maxFeePerGas
  const estimatedFee = gasEstimate * maxFeePerGas;
  console.log('估算需要的 ETH (wei):', estimatedFee.toString());
  console.log('估算需要的 ETH (ETH):', formatEther(estimatedFee));

  if (ethBalance < estimatedFee) {
    console.warn('当前账户 ETH 余额可能不足以支付此次交易的费用。');
    const cont = await ask('请先向该地址充值 ETH（faucet），充值完成后按回车继续，或输入 n 退出', '回车继续');
    if (cont.toLowerCase() === 'n') {
      console.log('已退出。');
      process.exit(0);
    }
    // 用户按回车后继续（并不自动轮询余额）
  }

  // 11. 在发送前再次确认
  console.log('------------ 交易确认 ------------');
  console.log('from:', account.address);
  console.log('to(token):', tokenAddress);
  console.log('to(recipient):', toAddress);
  console.log('amount(human):', amountHuman);
  console.log('amount(raw):', amountAsBigInt.toString());
  console.log('gasLimit:', gasEstimate.toString());
  console.log('maxPriorityFeePerGas:', maxPriorityFeePerGas.toString());
  console.log('maxFeePerGas:', maxFeePerGas.toString());
  const ok = await ask('确认发送交易? 输入 y 发送，其他退出', 'n');
  if (ok.toLowerCase() !== 'y') {
    console.log('已取消发送');
    process.exit(0);
  }

  // 12. 发送交易（walletClient 会自动签名）
  console.log('正在发送交易...');

  const txHash = await walletClient.sendTransaction({
    account,
    to: tokenAddress as Address,
    data,
    value: 0n,
    gas: gasEstimate,
    maxFeePerGas,
    maxPriorityFeePerGas
  });

  console.log('交易已发送, txHash =', txHash);

  // 等待上链
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  console.log('交易已上链，receipt:', receipt);
  console.log('交易完成，blockNumber:', receipt.blockNumber);

  rl.close();
}

main().catch((e) => {
  console.error('脚本出错:', e);
  rl.close();
  process.exit(1);
});
