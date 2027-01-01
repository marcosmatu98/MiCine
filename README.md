# MiCine para Fire TV

App para el Fire TV Stick que reproduce **tus propias listas IPTV**:

- **Listas M3U** (un enlace `http://…/lista.m3u`)
- **Cuentas Xtream Codes** (servidor, usuario y contraseña)

Tiene secciones de Directo, Películas y Series (con temporadas y episodios), un buscador y «Mi lista» con favoritos. También tiene «Seguir viendo»: si paras una peli o un episodio, la próxima vez continúa donde lo dejaste. Se maneja entero con el mando y el vídeo usa el reproductor nativo de Android (ExoPlayer), que acepta HLS, TS, MP4 y MKV. Si algo no se reproduce, puedes abrirlo con VLC desde la ficha.

La app no trae ningún contenido. Solo reproduce lo que tú añadas.

---

## 1. Conseguir el archivo APK (unos 10 minutos, sin instalar nada en el ordenador)

GitHub compila la app gratis en la nube.

1. Crea una cuenta gratuita en <https://github.com> si no tienes.
2. Pulsa **+ → New repository**. Ponle de nombre `MiCine`, márcalo como **Public** y pulsa **Create repository**.
3. En el repositorio vacío, pulsa **uploading an existing file**. Descomprime el ZIP y arrastra **todo el contenido de la carpeta `MiCine`** (no la carpeta en sí). Luego pulsa **Commit changes**.
4. **Importante:** la carpeta `.github` está oculta y a veces no se sube al arrastrar. Si después no ves la pestaña **Actions** con una tarea en marcha, créala a mano:
   - **Add file → Create new file**
   - Escribe como nombre `.github/workflows/build.yml`
   - Pega el contenido del archivo `build.yml` que viene en el ZIP y pulsa **Commit changes**.
5. Abre la pestaña **Actions**. Tarda unos 5 minutos y, si sale bien, aparece un ✅ verde.
6. El APK queda publicado en esta dirección (cambia `TU_USUARIO` por tu usuario de GitHub):
   `https://github.com/TU_USUARIO/MiCine/releases/latest/download/MiCine.apk`

## 2. Instalarlo en el Fire TV Stick

1. En el Fire TV, busca e instala la app gratuita **Downloader** (de AFTVnews).
2. Activa las opciones de desarrollador: ve a **Configuración → Mi Fire TV → Acerca de**, ponte encima del nombre del dispositivo y pulsa **OK 7 veces seguidas**.
3. Ve a **Configuración → Mi Fire TV → Opciones para desarrolladores → Instalar aplicaciones desconocidas** y activa **Downloader**.
4. Abre Downloader, escribe la dirección del paso 1.6 y pulsa **Go**. Cuando termine la descarga, pulsa **Instalar**.
5. MiCine aparece en **Tus apps** (si no la ves, mira en «Ver todo»). Puedes moverla a la fila principal.

**Truco:** para no teclear la dirección larga con el mando, acórtala en <https://aftv.news>, que te da un número corto para Downloader.

Para actualizar la app, sube los archivos cambiados a GitHub y repite el paso 2.4. La instalación sustituye la versión anterior y conservas tus listas.

## 3. Uso

- La primera vez se abre **Ajustes**. Elige «Enlace M3U» o «Xtream Codes», rellena los datos y pulsa guardar.
- Usa la **cruceta** para moverte, **OK** para entrar y **Atrás** para volver.
- Con el botón **☰ (menú)** sobre una portada la añades a Mi lista o la quitas.
- En el reproductor, la cruceta adelanta y retrocede. Con el botón de ajustes del reproductor cambias el idioma del audio y los subtítulos.
- **Canales:** al abrir uno, **arriba/abajo** cambia de canal, **OK** abre la lista de canales encima de la imagen e **izquierda/derecha** muestra el rótulo con lo que echan ahora y después (si tu proveedor Xtream tiene guía).
- **Filtro por país:** arriba en Directo hay botones por país (España, Reino Unido…), detectados por el principio del nombre: «ES:», «|ES|», «[ES]» o 🇪🇸. La columna de la izquierda muestra solo las categorías de ese país. Tu país preferido (España por defecto, se cambia en Ajustes) sale siempre primero y Directo se abre filtrado por él.
- Los canales marcados con ☰ salen en la categoría **★ Favoritos**, la primera de Directo. En Ajustes → «Al abrir la app» puedes elegir que arranque directamente en el último canal que viste.
- Si los canales en directo no arrancan, ve a Ajustes y cambia el formato HLS ⇄ TS.
- Puedes tener varias listas guardadas y cambiar entre ellas desde Ajustes.

## Estructura del proyecto

```
app/src/main/java/com/micine/app/MainActivity.kt   WebView + puente nativo (descargas sin CORS)
app/src/main/java/com/micine/app/PlayerActivity.kt Reproductor ExoPlayer (Media3) con reanudación
app/src/main/assets/web/                           Interfaz (HTML/CSS/JS) pensada para el mando
.github/workflows/build.yml                        Compilación automática en GitHub
```

Si quieres compilarla en tu PC con Android Studio, abre la carpeta, pulsa **Build → Build APK(s)** e instálala con `adb install`.
