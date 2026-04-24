// Mocking the bridge mapping function to test it locally
function toNativeConfig(config) {
    const native = {
        brain: {
            provider: config.brain?.provider,
            model: config.brain?.model,
            api_key: config.brain?.apiKey,
            temperature: config.brain?.temperature,
            max_tokens: config.brain?.maxTokens || config.brain?.max_tokens,
            local: config.brain?.local ? {
                threads: config.brain.local.threads,
                gpu_layers: config.brain.local.gpuLayers,
                unload_timeout: config.brain.local.unloadTimeout,
            } : undefined
        },
        knowledge: {
            dirs: config.knowledge?.dirs || [],
            files: config.knowledge?.files || [],
            urls: config.knowledge?.urls || [],
            external_project: config.knowledge?.externalProject,
        },
        watch: {
            terminal: config.watch?.terminal || 'npm run dev',
            auto_fix: config.watch?.autoFix ?? true,
            confirm_before_fix: config.watch?.confirmBeforeFix ?? false,
            dirs: config.watch?.dirs || [],
        }
    };
    return native;
}
const testConfig = {
    brain: {
        provider: 'local',
        model: 'llama3.2',
        temperature: 0.3,
        maxTokens: 2048,
        local: {
            threads: 8,
            gpuLayers: 64,
            unloadTimeout: 30
        }
    },
    knowledge: {
        dirs: ['./src'],
        externalProject: 'test-project'
    },
    watch: {
        autoFix: true,
        confirmBeforeFix: true
    }
};
const result = toNativeConfig(testConfig);
console.log('--- MAPPING TEST ---');
console.log('Original maxTokens:', testConfig.brain.maxTokens);
console.log('Native max_tokens:', result.brain.max_tokens);
console.log('Original gpuLayers:', testConfig.brain.local.gpuLayers);
console.log('Native gpu_layers:', result.brain.local.gpu_layers);
console.log('Original autoFix:', testConfig.watch.autoFix);
console.log('Native auto_fix:', result.watch.auto_fix);
console.log('Original externalProject:', testConfig.knowledge.externalProject);
console.log('Native external_project:', result.knowledge.external_project);
if (result.brain.max_tokens === 2048 && result.brain.local.gpu_layers === 64 && result.watch.auto_fix === true) {
    console.log('\n✅ TEST PASSED: Mapping is correct!');
}
else {
    console.log('\n❌ TEST FAILED: Mapping mismatch!');
    process.exit(1);
}
export {};
