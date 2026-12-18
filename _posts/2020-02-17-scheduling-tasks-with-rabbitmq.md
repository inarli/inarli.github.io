---
layout: post
date: 2020-02-17 10:03
title:  "Scheduling Tasks with RabbitMQ"
lang: en
ref: rabbitmq-delayed-messages
permalink: /rabbitmq/scheduling-tasks-with-rabbitmq.html
description: "Use the RabbitMQ Delayed Message plugin to process messages when you choose, not just in order: installing it, setting up an x-delayed-message exchange, and a PHP example."
image: https://cdn-images-1.medium.com/max/4512/1*kXLNlwyvPbQJDDrlVbSPLw.jpeg
mood: happy
category:
- RabbitMQ
tags:
- rabbit mq
- x delay queue
- queue
- php
---
![Photo by Hal Gatewood on Unsplash](https://cdn-images-1.medium.com/max/4512/1*kXLNlwyvPbQJDDrlVbSPLw.jpeg)


[RabbitMQ](https://www.rabbitmq.com) is an open-source message broker that helps your application work asynchronously by queueing up the jobs it needs to do.

Here is how it works in practice:
Say you send a "Welcome" email to every user who signs up on your site. If you built that as a step that runs during sign-up, your user has to wait for as long as your application takes to send the email. Put the job in a queue instead, and your user can finish signing up and carry on, while RabbitMQ quietly whispers the email job into your application's ear.

This gives you a few wins:
<!--more-->

* Your users wait less, so they get a better experience.
* Your application doesn't spend resources doing the work on the spot, so it can answer more requests.
* If something goes wrong while sending the email, your application's flow isn't directly affected.

### So why did we want to schedule messages at Zingat instead of processing them in order?

Normally, every message you hand to RabbitMQ is processed when its turn comes, depending on how busy your application is. We needed to schedule ours, though: we send thousands of requests to third-party services in the middle of the night, which makes it hard for those services to answer all of them, and sometimes we get no response at all. We thought spreading the requests out over time could ease the problem to some extent. And it did!

At first we assumed RabbitMQ didn't support this, and we even considered handling the timing ourselves before publishing to the queue, which wouldn't have been unreasonable either. After a bit more digging, we found out it could be done with a plugin, so we rolled up our sleeves.

For this you need to install the "RabbitMQ Delayed Message" plugin.
You can download it from [http://www.rabbitmq.com/community-plugins.html](http://www.rabbitmq.com/community-plugins.html).

![Click the download link to get the plugin file (with the .ez extension)](https://cdn-images-1.medium.com/max/2000/1*A0e7lI7Ysi2FGIQOI3IcIQ.png)

Unzip the plugin and copy the .ez file into RabbitMQ's plugins folder. You can use the command below to find the directory. (*Copy it into the Plugin Archives directory.*)

![](https://cdn-images-1.medium.com/max/3796/1*lgx-hBep4JeguK-c5QvZzQ.png)

Once the plugin is in the directory, you can check the status of your plugins with the list command.

![As you can see, RabbitMQ has recognized the plugin, but it is still disabled.](https://cdn-images-1.medium.com/max/2616/1*DM9QOQqwdUqUDtlx2CxlEA.png)

Now it's time to enable the plugin. You can use the command below for that.

![The plugin is now enabled and ready to go](https://cdn-images-1.medium.com/max/2616/1*Ff8H1Ew__RG0GUEGq5T9TA.png)

The plugin is now up and running.
Next, we need to create an exchange of type x-delayed-message in the RabbitMQ management UI.

If the UI doesn't open at its default address, [http://localhost:15672](http://localhost:15672), the plugins it needs aren't enabled yet. To fix that, enable the rabbitmq_management plugin.

![This plugin gives RabbitMQ a management UI, great!](https://cdn-images-1.medium.com/max/2376/1*q0e9DMiJGerqu7sC5h1zzw.png)

In the Exchanges tab, open *Add a new exchange*, set the type to *x-delayed-message*, add the argument x-delayed-type = topic and save.

![](https://cdn-images-1.medium.com/max/2000/1*Cx6mG90L6FNsWIN7gtQK1A.png)

Then create a new queue; this is where we will send our messages. I called it scheduled-queue to match its purpose, but you can name it however you like.

![](https://cdn-images-1.medium.com/max/2000/1*JYK9FCqoL5ldHeN6o4b5ew.png)

Next, we need to bind this queue to the exchange with a routing key.

![Click the name of the queue you created to open its details.](https://cdn-images-1.medium.com/max/2000/1*F6hPAKBqLg7nWhQhxUYssw.png)

That's all there is to it.

Now all we have to do in the application is add a header called *x-delay*, with a value in milliseconds, when we publish a message to the scheduled queue.

In our PHP project we use the [php-amqplib/php-amqplib](https://github.com/php-amqplib/php-amqplib) package as our RabbitMQ client. To publish a scheduled message with it, we would write code like this:
{% highlight php linenos %}
<?php
public function scheduledPublish()
    {
        $headers = new AMQPTable();
        $delay = 60000; // 1 minute
        $headers->set('x-delay', $delay, AMQPTable::T_INT_LONG);
        $exchangeName = 'delayed';
        $routingKey = 'delayed-messages';
        $properties = [
            'content_type' => 'text/plain',
            'delivery_mode' => 2
        ];
        $payload = [
            'message' => 'A scheduled RabbitMQ message'
        ];
        $msg = new AMQPMessage(json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $properties);
        $msg->set('application_headers', $headers);
        try {
            $this->channel->basic_publish($msg, $exchangeName, $routingKey, true);
            $this->channel->wait_for_pending_acks();
        } catch (\Exception $e) {
            return false;
        }
        return true;
    }
{% endhighlight %}

Thanks for reading.
