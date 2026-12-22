# Third-party notices

## katago-web

`src/engine/katago/binModelParser.ts` (the model version 17 readers) and
`src/engine/katago/transformer.ts` follow the KataGo v17 export layout and the
transformer block math as katago-web implements them; that package was the
reference for the port, and its outputs are what the port was checked against.
The code here is written for this app's model classes, but where it follows
katago-web it is offered under katago-web's license:

```
MIT License

Copyright (c) 2026 Junwoo Kim

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Inter

The bundled Latin variable font is [Inter](https://rsms.me/inter/), distributed by Fontsource under the [SIL Open Font License 1.1](public/Inter-OFL.txt).

## Built-in KataGo

The files under `public/native/` include the KataGo C++ analysis and GTP
commands with Eigen inference, built with Emscripten. [Licenses and source
information](public/native/NOTICE.txt) ship with the app. See
[the build and verification instructions](native/README.md).

## KataGo's 9x9 opening books

`public/books/` holds excerpts of the opening books at
[katagobooks.org](https://katagobooks.org), Copyright 2026 David J Wu
("lightvector"). [Their license](public/books/LICENSE.txt) ships with the app.
`scripts/build-opening-book.py` makes the excerpts.
