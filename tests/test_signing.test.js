const { ClobClient, OrderType, Side } = require('@polymarket/clob-client');
const { Wallet } = require('ethers');
require('dotenv').config();

async function testSigning() {
  console.log('Testing ClobClient signing...');

  const privateKey = process.env.POLY_PRIVATE_KEY;
  if (!privateKey) {
    console.log('❌ No private key found');
    process.exit(1);
  }

  try {
    const wallet = new Wallet(privateKey);
    console.log('✅ Wallet created, address:', wallet.address);
    
    const client = new ClobClient('https://clob.polymarket.com', 137, wallet);
    console.log('✅ ClobClient created with signer');
    
    // Try to create an order (won't submit)
    const orderParams = {
      tokenID: '0x1234567890123456789012345678901234567890', // dummy token
      price: 0.5,
      side: Side.BUY,
      size: 10,
      orderType: OrderType.GTC,
      feeRateBps: 50
    };
    
    console.log('Attempting to create order...');
    const order = await client.createOrder(orderParams);
    console.log('✅ Order created');
    
    // Check if order has signature
    if (order.signature) {
      console.log('✅ Order has signature:', order.signature.substring(0, 20) + '...');
      console.log('Full signature length:', order.signature.length);
    } else {
      console.log('❌ Order has no signature');
    }
    
    // Check order structure
    console.log('\nOrder structure:');
    console.log('- tokenID:', order.tokenID);
    console.log('- side:', order.side);
    console.log('- price:', order.price);
    console.log('- size:', order.size);
    console.log('- feeRateBps:', order.feeRateBps);
    console.log('- signature exists:', !!order.signature);
    
  } catch (error) {
    console.log('❌ Error:', error.message);
    if (error.response) {
      console.log('Response status:', error.response.status);
      console.log('Response data:', error.response.data);
    }
  }
}

testSigning();