package com.vedant.devicetracker

import android.util.Log
import com.hivemq.client.mqtt.mqtt3.Mqtt3AsyncClient
import com.hivemq.client.mqtt.mqtt3.Mqtt3Client
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

private const val TAG = "MqttManager"

object MqttManager {

    private var client: Mqtt3AsyncClient? = null

    fun connect(onConnected: (() -> Unit)? = null) {
        if (client?.state?.isConnected == true) {
            onConnected?.invoke()
            return
        }

        val willPayload = JSONObject()
            .put("status", "offline")
            .put("timestamp", System.currentTimeMillis() / 1000)
            .toString()
            .toByteArray(StandardCharsets.UTF_8)

        client = Mqtt3Client.builder()
            .identifier(Config.MQTT_CLIENT_ID)
            .serverHost(Config.MQTT_HOST)
            .serverPort(Config.MQTT_PORT)
            .automaticReconnect()
                .initialDelay(3, TimeUnit.SECONDS)
                .maxDelay(30, TimeUnit.SECONDS)
                .applyAutomaticReconnect()
            .willPublish()
                .topic(Config.MQTT_TOPIC_STATUS)
                .payload(willPayload)
                .retain(true)
                .applyWillPublish()
            .buildAsync()

        client!!.connectWith()
            .cleanSession(true)
            .send()
            .whenComplete { _, err ->
                if (err != null) {
                    Log.e(TAG, "Connect failed: ${err.message}")
                } else {
                    Log.i(TAG, "Connected to ${Config.MQTT_HOST}")
                    publishStatus("online")
                    onConnected?.invoke()
                }
            }
    }

    fun publish(payload: String) {
        val c = client ?: return
        if (!c.state.isConnected) {
            Log.w(TAG, "Not connected — skipping publish")
            return
        }
        c.publishWith()
            .topic(Config.MQTT_TOPIC_LOCATION)
            .payload(payload.toByteArray(StandardCharsets.UTF_8))
            .retain(true)
            .qos(com.hivemq.client.mqtt.datatypes.MqttQos.AT_LEAST_ONCE)
            .send()
            .whenComplete { _, err ->
                if (err != null) Log.e(TAG, "Publish failed: ${err.message}")
                else Log.d(TAG, "Published: $payload")
            }
    }

    fun disconnect() {
        publishStatus("offline")
        client?.disconnect()
        client = null
    }

    private fun publishStatus(status: String) {
        val c = client ?: return
        val payload = JSONObject()
            .put("status", status)
            .put("timestamp", System.currentTimeMillis() / 1000)
            .toString()
            .toByteArray(StandardCharsets.UTF_8)
        c.publishWith()
            .topic(Config.MQTT_TOPIC_STATUS)
            .payload(payload)
            .retain(true)
            .send()
    }
}
