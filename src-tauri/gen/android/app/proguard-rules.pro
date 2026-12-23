# El puente se llama por nombre desde JavaScript.
-keepclassmembers class app.cuadra.android.** {
    @android.webkit.JavascriptInterface <methods>;
}
