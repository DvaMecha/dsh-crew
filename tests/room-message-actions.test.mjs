import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCommand } from '../src/host/domain.js'
import { createTestSeedState } from './support/test-seed.mjs'

function fixture() {
  const seed = createTestSeedState()
  const room = seed.rooms[0]
  const now = Date.now()
  seed.messages.push(
    { id: 'msg-user-1', roomId: room.id, type: 'user', senderId: 'you', content: '第一条问题', minRank: 0, time: now - 4000 },
    { id: 'msg-sys', roomId: room.id, type: 'system', content: '系统提示', minRank: 0, time: now - 3000 },
    { id: 'msg-assistant-1', roomId: room.id, type: 'assistant', senderId: 'emp-eula', content: '第一条回答', minRank: 0, time: now - 2000 },
    { id: 'msg-user-2', roomId: room.id, type: 'user', senderId: 'you', content: '第二条问题', minRank: 0, time: now - 1000 },
    { id: 'msg-assistant-2', roomId: room.id, type: 'assistant', senderId: 'emp-eula', content: '第二条回答', minRank: 0, time: now },
  )
  return { seed, room }
}

test('message.feedback toggles up/down for user and assistant messages and clears on null', () => {
  const { seed, room } = fixture()
  const message = seed.messages.find(m => m.id === 'msg-assistant-2')
  const up = applyCommand(seed, 'message.feedback', { roomId: room.id, messageId: message.id, feedback: 'up' })
  assert.deepEqual(up.result, { messageId: message.id, feedback: 'up' })
  assert.equal(up.state.messages.find(m => m.id === message.id).feedback, 'up')
  const down = applyCommand(up.state, 'message.feedback', { roomId: room.id, messageId: message.id, feedback: 'down' })
  assert.equal(down.state.messages.find(m => m.id === message.id).feedback, 'down')
  const cleared = applyCommand(down.state, 'message.feedback', { roomId: room.id, messageId: message.id, feedback: null })
  assert.equal(cleared.state.messages.find(m => m.id === message.id).feedback, undefined)
  const unknownValue = applyCommand(up.state, 'message.feedback', { roomId: room.id, messageId: message.id, feedback: 'other' })
  assert.equal(unknownValue.result.feedback, null)
  assert.equal(unknownValue.state.messages.find(m => m.id === message.id).feedback, undefined)
  const user = applyCommand(cleared.state, 'message.feedback', { roomId: room.id, messageId: 'msg-user-2', feedback: 'up' })
  assert.equal(user.state.messages.find(m => m.id === 'msg-user-2').feedback, 'up')
  assert.throws(() => applyCommand(seed, 'message.feedback', { roomId: room.id, messageId: 'msg-sys', feedback: 'up' }), err => err.code === 'message_not_found')
  assert.throws(() => applyCommand(seed, 'message.feedback', { roomId: room.id, messageId: 'missing', feedback: 'up' }), err => err.code === 'message_not_found')
})

test('room.branch copies history through the chosen message only, resets summary cursors, and activates the new room', () => {
  const { seed, room } = fixture()
  const all = seed.messages.filter(m => m.roomId === room.id)
  const selected = all[all.length - 2] // user message after an earlier answer
  const expected = all.slice(0, all.indexOf(selected) + 1).filter(m => m.type !== 'status')
  const expectedNonSystem = expected.filter(m => m.type !== 'system')
  const beforeCount = seed.messages.length
  const beforeRoomCount = seed.rooms.length
  const out = applyCommand(seed, 'room.branch', { roomId: room.id, messageId: selected.id })
  assert.equal(out.result.sourceRoomId, room.id)
  assert.equal(out.result.messageId, selected.id)
  assert.equal(out.result.copiedMessages, expected.length)
  assert.equal(out.state.rooms.length, beforeRoomCount + 1)
  const created = out.state.rooms.find(r => r.id === out.result.roomId)
  assert.ok(created)
  assert.equal(created.name, `${room.name} · 分支`)
  assert.equal(created.workspacePath, room.workspacePath)
  assert.deepEqual(created.members, room.members)
  assert.equal(created.humanRounds, 0)
  assert.equal(created.summaryAfterRound, 0)
  assert.equal(created.summaryLastMessageId, '')
  assert.equal(created.summaryLastPath, '')
  assert.equal(out.state.activeRoomId, created.id)
  assert.equal(out.state.activeView, 'rooms')
  const branchMessages = out.state.messages.filter(m => m.roomId === created.id)
  const copiedNonSystem = branchMessages.filter(m => m.type !== 'system')
  assert.equal(copiedNonSystem.length, expectedNonSystem.length)
  assert.deepEqual(copiedNonSystem.map(m => m.content), expectedNonSystem.map(m => m.content))
  assert.equal(new Set(branchMessages.map(m => m.id)).size, branchMessages.length)
  assert.match(branchMessages.at(-1).content, /创建分支/)
  assert.deepEqual(branchMessages.filter(m => m.type === 'system').map(m => m.content), [...expected.filter(m => m.type === 'system').map(m => m.content), branchMessages.at(-1).content])
  assert.equal(out.state.messages.filter(m => m.roomId === room.id).length, all.length, 'source room keeps its history')
  assert.equal(out.state.messages.length, beforeCount + expected.length + 1)
  assert.equal(out.state.messages.some(m => m.roomId === created.id && m.content === '第二条回答'), false, 'messages after the target are not copied')
  const custom = applyCommand(seed, 'room.branch', { roomId: room.id, messageId: selected.id, name: '  专题分支  ' })
  assert.equal(custom.state.rooms.find(r => r.id === custom.result.roomId).name, '专题分支')
  assert.throws(() => applyCommand(seed, 'room.branch', { roomId: room.id, messageId: 'msg-sys' }), err => err.code === 'message_not_branchable')
  assert.throws(() => applyCommand(seed, 'room.branch', { roomId: room.id, messageId: 'missing' }), err => err.code === 'message_not_found')
})
