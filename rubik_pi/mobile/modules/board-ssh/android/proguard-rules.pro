# JSch loads its ciphers, key exchanges and random source by class name at runtime.
-keep class com.jcraft.jsch.** { *; }
# Optional integrations JSch references but this app does not ship.
-dontwarn org.bouncycastle.**
-dontwarn org.newsclub.net.unix.**
-dontwarn com.sun.jna.**
-dontwarn org.apache.logging.log4j.**
-dontwarn org.slf4j.**
-dontwarn org.ietf.jgss.**
-dontwarn javax.security.auth.**
