# Kura

Organizador de músicas baixadas para Windows e Linux: pastas, energia de 1 a 5, tags e player com waveform.

- Os arquivos ficam onde estão. O app só os move de pasta, a seu pedido, e nunca altera o conteúdo nem sobrescreve outro arquivo.
- Energia e tags ficam em `library.json`, fora das músicas: `~/.config/my-collection` no Linux, `%APPDATA%\my-collection` no Windows. Faça backup desse arquivo. (A pasta usa o primeiro nome do app.)
- Música movida ou renomeada fora do app mantém as anotações: ela é reconhecida pelo conteúdo.

Toca MP3, WAV, FLAC, AIFF, M4A (AAC), OGG e Opus. WMA e ALAC aparecem na lista, mas não tocam.

## Atalhos

| Tecla | Ação |
| --- | --- |
| `Espaço` / `Enter` | Pausar / tocar a selecionada |
| `1` a `5`, `0` | Definir energia, limpar |
| `T` / `M` | Editar tags / mover para pasta |
| `←` `→` | Voltar ou avançar 5 s (30 s com `Shift`) |
| `Ctrl+Z` | Desfazer a última movimentação |
| `Ctrl+F` / `Ctrl+N` | Buscar / nova pasta |

## Desenvolvimento

```bash
npm install
npm start            # compila a interface e abre o app
npm test
npm run dist:linux   # .deb em dist/
npm run dist:win     # .zip para Windows em dist/ (funciona também a partir do Linux)
npm run dist:win:installer   # instalador .exe; precisa rodar no Windows
```

`src/main` acessa o disco (`library.js` tem as regras de pastas e anotações); `src/renderer` é a interface, em React com shadcn/ui.
