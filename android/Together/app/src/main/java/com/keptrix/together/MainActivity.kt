package com.keptrix.together

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.userProfileChangeRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject
import org.json.JSONObject

private val Navy = Color(0xFF0B1020)
private val Panel = Color(0xFF151F35)
private val Lavender = Color(0xFFA99AFF)
private val Muted = Color(0xFF8996B1)

class MainActivity : ComponentActivity() {
    private val auth by lazy { FirebaseAuth.getInstance() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            var email by remember { mutableStateOf("") }
            var password by remember { mutableStateOf("") }
            var displayName by remember { mutableStateOf("") }
            var creating by remember { mutableStateOf(false) }
            var busy by remember { mutableStateOf(false) }
            var message by remember { mutableStateOf("") }
            var signedInEmail by remember { mutableStateOf(auth.currentUser?.takeIf { it.isEmailVerified }?.email) }

            MaterialTheme(colorScheme = darkColorScheme(background = Navy, surface = Panel, primary = Lavender, onBackground = Color(0xFFEEF2FF), onSurface = Color(0xFFEEF2FF))) {
                Surface(Modifier.fillMaxSize(), color = Navy) {
                    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        Text("t· Together", color = Lavender, fontSize = 28.sp, fontWeight = FontWeight.ExtraBold)
                        Text(if (signedInEmail != null) "You're signed in." else if (creating) "Create your account." else "Welcome back.", fontSize = 27.sp, fontWeight = FontWeight.Bold)
                        Text("A private space for the people who matter.", color = Muted)
                        if (signedInEmail == null) {
                            if (creating) {
                                OutlinedTextField(displayName, { displayName = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            }
                            OutlinedTextField(email, { email = it }, label = { Text("Email address") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), singleLine = true, modifier = Modifier.fillMaxWidth())
                            OutlinedTextField(password, { password = it }, label = { Text("Password (8+ characters)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth())
                            Button(enabled = !busy, onClick = {
                                if (email.isBlank() || password.length < 8 || (creating && displayName.isBlank())) {
                                    message = "Enter your details. Passwords must be at least 8 characters."
                                } else {
                                    busy = true
                                    if (creating) {
                                        auth.createUserWithEmailAndPassword(email.trim(), password).addOnCompleteListener { task ->
                                            if (task.isSuccessful) {
                                                val user = auth.currentUser
                                                val profile = userProfileChangeRequest { this.displayName = displayName.trim() }
                                                user?.updateProfile(profile)?.addOnCompleteListener {
                                                    user.sendEmailVerification().addOnCompleteListener { verify ->
                                                        message = if (verify.isSuccessful) "Account created. Verify your email, then sign in." else "Account created, but the verification email could not be sent. Try again from sign-in."
                                                        auth.signOut(); busy = false; creating = false
                                                    }
                                                } ?: run { message = "Could not create your profile."; busy = false }
                                            } else { message = task.exception?.localizedMessage ?: "Could not create account."; busy = false }
                                        }
                                    } else {
                                        auth.signInWithEmailAndPassword(email.trim(), password).addOnCompleteListener { task ->
                                            if (!task.isSuccessful) {
                                                message = task.exception?.localizedMessage ?: "Sign-in failed."; busy = false
                                            } else {
                                                val user = auth.currentUser
                                                if (user?.isEmailVerified != true) {
                                                    user?.sendEmailVerification()
                                                    auth.signOut()
                                                    message = "Please verify your email. We sent you a verification link."
                                                    busy = false
                                                } else {
                                                    user.getIdToken(true).addOnSuccessListener { token ->
                                                        lifecycleScope.launch {
                                                            val result = withContext(Dispatchers.IO) { syncAccount(token.token.orEmpty(), user.displayName.orEmpty()) }
                                                            message = result
                                                            if (result == "Account connected.") signedInEmail = user.email
                                                            busy = false
                                                        }
                                                    }.addOnFailureListener { message = "Could not verify your session."; busy = false }
                                                }
                                            }
                                        }
                                    }
                                }
                            }, modifier = Modifier.fillMaxWidth()) { Text(if (busy) "Please wait…" else if (creating) "Create account" else "Sign in") }
                            TextButton(onClick = { creating = !creating; message = "" }) { Text(if (creating) "Already have an account? Sign in" else "New to Together? Create account") }
                            if (!creating) TextButton(onClick = {
                                if (email.isBlank()) message = "Enter your email address first."
                                else auth.sendPasswordResetEmail(email.trim()).addOnCompleteListener { message = if (it.isSuccessful) "If the account exists, a reset email has been sent." else "Could not send reset email." }
                            }) { Text("Forgot password?") }
                        } else {
                            Text(signedInEmail.orEmpty(), color = Muted)
                            Text("Your account is connected. Circle and sharing features will appear as they are enabled.", color = Muted)
                            Button(onClick = { auth.signOut(); signedInEmail = null; password = ""; message = "Signed out." }, modifier = Modifier.fillMaxWidth()) { Text("Sign out") }
                        }
                        if (message.isNotBlank()) Text(message, color = Lavender, fontSize = 13.sp)
                        Spacer(Modifier.weight(1f))
                        Text("Adults control their own location sharing. Sharing is never enabled without consent.", color = Muted, fontSize = 12.sp)
                    }
                }
            }
        }
    }

    private fun syncAccount(token: String, displayName: String): String {
        val base = BuildConfig.TOGETHER_API_BASE.trimEnd('/')
        if (base.isBlank()) return "Account created, but Together API is not configured yet."
        return try {
            val connection = (URL("$base/v1/me").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10000
                readTimeout = 10000
                setRequestProperty("Authorization", "Bearer $token")
            }
            val code = connection.responseCode
            connection.disconnect()
            if (code !in 200..299) return "Sign-in succeeded, but account setup is pending (API $code)."
            if (displayName.isNotBlank()) {
                val profile = (URL(base + "/v1/me/profile").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 10000
                    readTimeout = 10000
                    setRequestProperty("Authorization", "Bearer $token")
                    setRequestProperty("Content-Type", "application/json")
                }
                profile.outputStream.use { it.write(JSONObject().put("displayName", displayName).toString().toByteArray(Charsets.UTF_8)) }
                val profileCode = profile.responseCode
                profile.disconnect()
                if (profileCode !in 200..299) return "Account connected, but profile setup is pending."
            }
            "Account connected."
        } catch (_: Exception) { "Sign-in succeeded, but the Together API could not be reached." }
    }
}
