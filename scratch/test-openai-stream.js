import 'dotenv/config';

async function test() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('No OPENAI_API_KEY found');
    return;
  }

  console.log('Testing OpenAI streaming...');
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Say hello in one word.' }],
      stream: true
    })
  });

  if (!res.ok) {
    console.error(`HTTP error! status: ${res.status}`);
    console.error(await res.text());
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value);
    console.log(`CHUNK: ${chunk}`);
  }
  console.log('DONE');
}

test();
