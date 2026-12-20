package com.keptrix.together

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Navy = Color(0xFF0B1020)
private val Panel = Color(0xFF151F35)
private val Lavender = Color(0xFFA99AFF)
private val Muted = Color(0xFF8996B1)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { TogetherApp() }
    }
}

@Composable
private fun TogetherApp() {
    MaterialTheme(colorScheme = darkColorScheme(
        background = Navy, surface = Panel, primary = Lavender,
        onBackground = Color(0xFFEEF2FF), onSurface = Color(0xFFEEF2FF)
    )) {
        Surface(modifier = Modifier.fillMaxSize(), color = Navy) {
            Column(
                modifier = Modifier.fillMaxSize().padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(22.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("t·", color = Lavender, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)
                    Text("  Together", fontSize = 23.sp, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(8.dp))
                Text("Stay close, stay safe.", fontSize = 28.sp, fontWeight = FontWeight.Bold)
                Text("A private space for the people who matter.", color = Muted, fontSize = 14.sp)
                Surface(color = Panel, shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Your circle", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        Text("Your family and trusted people will appear here once you sign in and create a circle.", color = Muted, fontSize = 13.sp)
                    }
                }
                Surface(color = Panel, shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Privacy comes first", fontWeight = FontWeight.Bold)
                        Text("Adults control their own location sharing. You can see when sharing is active and turn it off at any time.", color = Muted, fontSize = 13.sp)
                    }
                }
            }
        }
    }
}
