#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const pkg = JSON.parse(read('package.json'));
assert.equal(pkg.name, 'agent-voice-live', 'package name should be agent-voice-live');

const index = read('public/index.html');
assert.match(index, /Agent Voice Live/, 'index should show Agent Voice Live');
assert.match(index, /data-assistant="lola"/, 'home should include Lola card');
assert.match(index, /data-assistant="hermes"/, 'home should include Hermes card');

const app = read('public/app.js');
assert.match(app, /currentAssistant/, 'frontend should track selected assistant');
assert.match(app, /assistantId/, 'frontend should send assistantId');
assert.match(app, /assistant=/, 'frontend API calls should be assistant-scoped');
assert.match(app, /showHomeView/, 'frontend should have a home view');

const store = read('src/services/conversationStore.ts');
assert.match(store, /AssistantId/, 'conversation store should type assistant ids');
assert.match(store, /conversationDir\(assistantId\)/, 'conversation store should isolate dirs by assistant');

const liveSocket = read('src/ws/liveSocket.ts');
assert.match(liveSocket, /assistantId/, 'websocket should carry assistantId');
assert.match(liveSocket, /getAssistantProfile/, 'websocket should use assistant profile labels');

const gemini = read('src/services/geminiLive.ts');
assert.match(gemini, /assistantProfiles/, 'Gemini bridge should use assistantProfiles');
assert.match(gemini, /executeAssistantTool/, 'Gemini tool execution should route by assistant');

assert.ok(fs.existsSync(path.join(root, 'src/services/lolaContext.ts')), 'Lola context should exist');
assert.ok(fs.existsSync(path.join(root, 'src/services/lolaTools.ts')), 'Lola tools should exist');
assert.ok(fs.existsSync(path.join(root, 'src/services/openclawBridge.ts')), 'Lola OpenClaw bridge should exist');
assert.ok(fs.existsSync(path.join(root, 'src/services/assistantProfiles.ts')), 'assistant profile registry should exist');

console.log('Agent Voice Live structural smoke test OK');
