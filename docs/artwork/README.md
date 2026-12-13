# DemonSave PS3 icon

[Rounded Spine](demonsave.png) is the active icon for the desktop and web app. The [design gallery](options/index.html) lists it as [option 11](options/11-rounded-spine.png). Compare the [first three books](options/book-comparison.png), the [bookmark positions](options/ribbon-comparison.png) or the [rounded spine](options/spine-comparison.png). The [generation prompts](options/README.md) document each revision.

Tauri generates the desktop files from the active icon. The web app uses the same 32×32 PNG as its favicon. Run these commands from the project root in Bash to update only the formats used by the app.

```sh
npm run tauri -- icon docs/artwork/demonsave.png --output target/app-icons
cp target/app-icons/{32x32.png,64x64.png,128x128.png,128x128@2x.png,icon.png,icon.ico,icon.icns} src-tauri/icons/
```
