; The page comes after scope selection and elevation, before any files are removed.
!ifdef BUILD_UNINSTALLER
  !define removeDefaultUninstallWelcomePage
  Var DawanjiDeleteSettings
  Var DawanjiCheckbox
  !macro DawanjiUninstallPage
    UninstPage custom un.DawanjiSettingsPage un.DawanjiSettingsLeave
    Function un.DawanjiSettingsPage
      StrCpy $DawanjiDeleteSettings 0
      ${If} ${isUpdated}
        Abort
      ${EndIf}
      !insertmacro MUI_HEADER_TEXT "卸载大湾鸡桌宠" "请选择是否保留当前账户的用户配置。"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateLabel} 0 4u 100% 24u "默认保留用户配置，重新安装后可继续使用。"
      Pop $0
      ${NSD_CreateCheckbox} 0 32u 100% 16u "删除用户配置"
      Pop $DawanjiCheckbox
      ${NSD_CreateLabel} 12u 52u 93% 34u "勾选后将删除接口设置、已保存的密钥、显示和互动设置。此操作无法撤销。"
      Pop $0
      ${NSD_CreateLabel} 0 96u 100% 32u "角色文件、已下载的角色包、长期偏好和日程都会保留。"
      Pop $0
      nsDialogs::Show
    FunctionEnd
    Function un.DawanjiSettingsLeave
      ${NSD_GetState} $DawanjiCheckbox $DawanjiDeleteSettings
    FunctionEnd
  !macroend

  !macro DawanjiCleanSettings directory
    ${IfNot} ${Silent}
    ${AndIfNot} ${isUpdated}
    ${AndIf} $DawanjiDeleteSettings == ${BST_CHECKED}
      Push $0
      Push $1
      StrCpy $0 "${directory}"
      System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
      ${If} $1 != -1
        IntOp $1 $1 & 0x400
        ClearErrors
        ${If} $1 == 0
          Delete "$0\settings.json.tmp"
          Delete "$0\settings.json"
        ${Else}
          SetErrors
        ${EndIf}
        ${If} ${Errors}
          MessageBox MB_OK|MB_ICONEXCLAMATION "无法完全删除用户配置，请检查目录。$\r$\n$0" /SD IDOK
        ${EndIf}
      ${EndIf}
      Pop $1
      Pop $0
    ${EndIf}
  !macroend

  !macro customUnInstall
    SetShellVarContext current
    ${If} $APPDATA != ""
      !insertmacro DawanjiCleanSettings "$APPDATA\dawanji-desktop"
    ${EndIf}
    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  !macroend
!endif
