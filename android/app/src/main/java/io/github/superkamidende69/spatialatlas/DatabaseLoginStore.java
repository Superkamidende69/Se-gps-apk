package io.github.superkamidende69.spatialatlas;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Stores the database profile in app-private preferences using an Android Keystore key. */
public final class DatabaseLoginStore {
    private static final String ALIAS = "spatial-atlas-database";
    private static final String PROFILE = "profile";
    private final SharedPreferences preferences;

    DatabaseLoginStore(Context context) {
        preferences = context.getSharedPreferences("database_login", Context.MODE_PRIVATE);
    }

    public String load() throws Exception {
        String stored = preferences.getString(PROFILE, null);
        if (stored == null) return null;
        String[] parts = stored.split(":", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false),
                new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    public void save(String profile) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] encrypted = cipher.doFinal(profile.getBytes(StandardCharsets.UTF_8));
        String stored = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":"
                + Base64.encodeToString(encrypted, Base64.NO_WRAP);
        if (!preferences.edit().putString(PROFILE, stored).commit()) {
            throw new IllegalStateException("Could not save the database login.");
        }
    }

    public void clear() {
        if (!preferences.edit().remove(PROFILE).commit()) {
            throw new IllegalStateException("Could not remove the database login.");
        }
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore keystore = KeyStore.getInstance("AndroidKeyStore");
        keystore.load(null);
        if (keystore.getKey(ALIAS, null) instanceof SecretKey existing) return existing;
        if (!create) throw new IllegalStateException("The database login key is unavailable.");

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }
}
