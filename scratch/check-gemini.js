
const API_KEY = 'AIzaSyCgWl1Em_waN3bGzJ11vo-qjuLQ2X1PzYc';
const models = ['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-2.0-flash'];

async function testModel(model) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${API_KEY}`;
  
  console.log(`\n--- Testando: ${model} ---`);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Diga "Uneven ON" se você estiver funcionando.' }] }]
      })
    });

    const data = await res.json();
    if (res.ok) {
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      console.log(`✅ Sucesso [${model}]: ${text?.trim()}`);
    } else {
      console.log(`❌ Erro [${model}] (HTTP ${res.status}): ${JSON.stringify(data.error || data)}`);
    }
  } catch (err) {
    console.log(`💥 Falha Crítica [${model}]: ${err.message}`);
  }
}

async function runAll() {
  for (const m of models) {
    await testModel(m);
  }
}

runAll();
