const fs = require('node:fs');
const path = require('node:path');

const packaged = path.join(__dirname, 'shared-ai');
const source = fs.existsSync(path.join(packaged, 'ai-interaction.js'))
  ? packaged : path.join(__dirname, '../../pets/yunduo/src');

const actionTags = fs.existsSync(path.join(packaged, 'ai-response.js'))
  ? packaged : path.join(__dirname, '../../pets/tiaotiao/runtime/electron');
const { parseActionTag } = require(path.join(actionTags, 'ai-response.js'));

function actionReply(result, actions) {
  if (!/[【[(（]/.test(result.text)) return result;
  const tagged = parseActionTag(result.text, actions);
  if (!tagged.action && !/\[\s*action\s*[:：]/i.test(result.text)) return result;
  return { ...result, text: tagged.text, action: tagged.action || result.action };
}

module.exports = {
  actionReply,
  lines: require(path.join(source, '../assets/companions.json')).lines,
  ...require(path.join(source, 'ai-interaction.js')),
  ...require(path.join(source, 'model-settings.js')),
  ...require(path.join(source, 'chat-attachments.js')),
  ...require(path.join(source, 'schedule-service.js')),
  ...require(path.join(source, 'office-harness.js')),
  preferences: require(path.join(source, 'preferences.js')),
  updater: require(path.join(source, 'updater.js')),
};
