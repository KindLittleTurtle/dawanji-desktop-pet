// Only project assets belong in the public feed. Never read an installed catalog.
const { groups, connections, overview, voices, topics, briefs, lines } = require('../pets/yunduo/assets/companions.json');
const cloud = require('../pets/yunduo/assets/character.json');

function source(catalog) {
  const roles = Object.values(catalog).map(pet => {
    const { id, name, selfReference, mediaVersion, profile } = pet;
    const essentials = profile.essentials || voices[id];
    const extra = id === 'yunduo' ? [...cloud.stageMemories, ...cloud.dialogueExamples.map(v => '语气参考，避免照抄：' + v)] : [];
    return { id, name, selfReference, mediaVersion, lines: lines[id],
      essentials: [...essentials, ...extra], topics: profile.topics || topics[id],
      proactiveBrief: profile.proactiveBrief || briefs[id] || pet.brief };
  });
  return { schema: 1, revision: require('../apps/dawanji-desktop/role-version.json').revision, network: { overview, groups, connections }, roles };
}

module.exports = { source };
