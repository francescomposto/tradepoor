; Inno Setup script: tradepoor-setup.exe from the PyInstaller folder dist\tradepoor.
; Built by .github/workflows/build.yml: ISCC /DAppVersion=x.y.z tradepoor.iss
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6B0E2C1A-7F3D-4C59-9A8E-2D4F1B7C3E90}
AppName=tradepoor
AppVersion={#AppVersion}
AppVerName=tradepoor {#AppVersion}
AppPublisher=Francesco Composto
AppPublisherURL=https://github.com/francescomposto/tradepoor
VersionInfoProductName=tradepoor
VersionInfoVersion={#AppVersion}
; per-user install (%LOCALAPPDATA%\Programs\tradepoor): no administrator prompt
PrivilegesRequired=lowest
DefaultDirName={autopf}\tradepoor
DisableProgramGroupPage=yes
LicenseFile=LICENSE
SetupIconFile=web\icon.ico
UninstallDisplayIcon={app}\tradepoor.exe
OutputDir=.
OutputBaseFilename=tradepoor-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
; files of an older version must not mix with the new ones
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "dist\tradepoor\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\tradepoor"; Filename: "{app}\tradepoor.exe"
Name: "{autodesktop}\tradepoor"; Filename: "{app}\tradepoor.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\tradepoor.exe"; Description: "{cm:LaunchProgram,tradepoor}"; Flags: nowait postinstall skipifsilent
