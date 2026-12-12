const byId = id => document.getElementById(id);
const form = byId('role');
const api = window.petApp;
const fields = ['petNickname','userName','userGender','proactive','proactiveMinutes','roam','shareContext'];
let autonomous = true;
function updateControls() {
  byId('proactiveMinutes').disabled = !byId('proactive').checked;
  byId('actionHint').hidden = autonomous || !byId('proactive').checked;
  byId('userGender').disabled = Boolean(byId('userName').value.trim());
}
function render(settings) {
  if (typeof settings.autoInteract === 'boolean') autonomous = settings.autoInteract;
  if (settings.characterName) byId('petNickname').placeholder = settings.originalName || settings.characterName;
  if (settings.defaultUserCall) byId('userGender').options[0].textContent = settings.defaultUserCall;
  for (const id of fields) {
    if (!(id in settings)) continue;
    const field = byId(id);
    if (field.type === 'checkbox') field.checked = settings[id];
    else field.value = settings[id];
  }
  updateControls();
}
function showError(error) { byId('status').textContent = error.message; }
form.addEventListener('input', () => { byId('status').textContent = ''; updateControls(); });
form.addEventListener('submit', async event => {
  event.preventDefault();
  byId('save').disabled = true;
  try {
    const data = Object.fromEntries(fields.map(id => {
      const field = byId(id);
      return [id, field.type === 'checkbox' ? field.checked : field.value.trim()];
    }));
    render(await api.saveRoleSettings(data));
    byId('status').textContent = '已保存';
  } catch (error) { showError(error); }
  finally { byId('save').disabled = false; }
});
async function preferences(action = api.getPreferences) {
  try {
    const items = await action();
    const list = byId('preferences');
    list.replaceChildren();
    for (const item of items) {
      const row = document.createElement('li');
      row.textContent = item.text;
      const button = document.createElement('button');
      button.className = 'quiet';
      button.type = 'button';
      button.textContent = '删除';
      button.onclick = () => preferences(() => api.removePreference(item.id));
      row.append(button);
      list.append(row);
    }
    if (!items.length) {
      const row = document.createElement('li');
      row.className = 'muted';
      row.textContent = '还没有记录偏好';
      list.append(row);
    }
    byId('sortPreferences').disabled = byId('clearPreferences').disabled = !items.length;
  } catch (error) { showError(error); }
}
api.getRoleSettings().then(value => { render(value); byId('save').disabled = false; }).catch(showError);
api.onAiSettingsUpdated(render);
api.onPreferencesChanged(() => preferences());
byId('sortPreferences').onclick = () => preferences(api.organizePreferences);
byId('clearPreferences').onclick = () => { if (confirm('清空这个角色的本地偏好？')) preferences(api.clearPreferences); };
preferences();
