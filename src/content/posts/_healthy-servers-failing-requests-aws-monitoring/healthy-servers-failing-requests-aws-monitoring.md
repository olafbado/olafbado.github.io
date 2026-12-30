---
title: "Healthy servers, failing requests: AWS monitoring for about $6 a month"
description: "A case study with a fictional company and a real AWS lab."
pubDatetime: 2026-12-30T09:00:00Z
draft: false
tags:
  - aws
  - monitoring
---

## Intro

A fictional B2B SaaS company sells maintenance software to property managers. Residents use its mobile app to report issues such as a water leak or a heating problem, and managers assign each request to a technician. One day the app stopped accepting requests from residents. A leak could not be reported, the repair started late, and the water damaged the apartment. Nobody was alerted when the app stopped working, and it took the developers a few hours to find the cause.

The cause was one wrong rule in the database's security group. It broke nothing at first, and the app failed only hours after the change.

After that incident, the company wanted to know about such problems before its customers did. It set one target:

> If submitting maintenance requests becomes unavailable, an alert must reach a developer's notification channel within five minutes, at any hour. A single dashboard should provide enough information to narrow down where the problem is and help diagnose the issue.

This article shows how to meet this target by setting up effective monitoring.

## The setup

To work on this, I rebuilt the company's system in a lab on AWS. The company is fictional, but the lab is real, and the test results in this article were measured on it.

The whole system runs in one AWS account, in one VPC in one region:

- An Application Load Balancer (ALB) in public subnets receives requests from the mobile app.
- The API runs on two EC2 instances in private subnets.
- PostgreSQL runs on RDS, also in a private subnet.

All infrastructure is defined in Terraform.

![Diagram of the system, read from left to right. Requests from the residents' mobile app reach a load balancer (ALB) inside a VPC. The load balancer sends them to two API servers on EC2, named api-1 and api-2. Both servers connect to a PostgreSQL database on RDS over port 5432. A dashed line shows outbound traffic from the servers through a NAT gateway to the internet.](./img/diagram-1-system.png)

_Diagram 1: the system._

Nothing watches the system: no alarms, no notifications, no dashboard and no runbooks. AWS collects basic metrics and the app writes logs on each server.

## What to monitor

The first thing is to know what to monitor. From the business side, the software is used for a few operations: submitting maintenance requests, assigning them to technicians and tracking repairs. Submitting a request is the critical one, because without it nothing else can start. So the scope is submitting maintenance requests.

Next I look at what this operation depends on. I follow one maintenance request through the system: it passes the load balancer, the API on EC2 and the database on RDS.

Then I check each component against the five failure categories that AWS calls SEEMS ([details here](https://docs.aws.amazon.com/prescriptive-guidance/latest/resilience-analysis-framework/overview.html)), because they give me a repeatable way to think about how a component can fail. The result is a matrix of risks, which I rank by how likely each one is and how much damage it does. Here is a simplified example:

| Component     | What can go wrong                                              | Likelihood | Impact |
| ------------- | -------------------------------------------------------------- | ---------- | ------ |
| Load balancer | No healthy server behind it                                    | Medium     | High   |
| API           | A bad release breaks submitting requests                       | High       | High   |
| Database      | The API can't connect to it after a wrong configuration change | Medium     | High   |

All three end the same way: residents can't submit requests. The third one is the hardest to catch, because the app keeps working right after the change and fails only later. A quick test after the change shows nothing. It is also the one behind this incident.

The next question is how to notice such a failure. A signal can come at two moments. A leading indicator warns before residents are affected. A lagging indicator shows that they already are.

For the wrong security group rule, none of the existing metrics works as a leading indicator, because everything looks normal until the first request fails. An early warning is possible: a small check could open a new database connection every minute, and it would fail right after the wrong change. But that adds complexity. So in this article I focus on the lagging indicator, the failing operation itself, because it covers a wider range of failures.

Before building any of this, I reproduce the incident, so there are numbers to compare against.

## Reproducing the incident

The cause was a wrong edit to the database's security group: the rule allowed the load balancer instead of the API servers. Open database connections kept working, because in this setup a rule change does not cut them. Within a day the app replaced its database connections with new ones, the new ones were blocked, and maintenance requests started to fail.

To reproduce it, I used k6 to send one maintenance request every 10 seconds. In the story the app replaces its database connections once a day. In the lab it does so every 10 minutes, so the test takes minutes and not a day.

- T0: the app has just been restarted, so all its database connections are new. The requests start.
- T3: I make the same wrong edit to the rule.
- T10: the app replaces its database connections.
- T22: I put the correct rule back.

|                 | T0–3 | T3–10 | T10–22    | After T22 |
| --------------- | ---- | ----- | --------- | --------- |
| Requests sent   | 17   | 42    | 71        | 8         |
| Requests failed | 0    | 0     | 71 (100%) | 0         |

No request failed for 7 minutes after the change. Then the app replaced its database connections, and every request failed with an HTTP 500. Requests worked again a few seconds after I put the correct rule back, without a restart.

The graphs show what CloudWatch recorded during the test. On the graphs, T0 is 13:45 UTC.

![Line graph from 13:40 to 14:10 UTC. Requests run at 6 a minute from 13:45. Failed requests stay at 0 until 13:53, appear at 13:54, equal all requests from 13:55 to 14:05, and are back at 0 from 14:07.](./img/graph-1-requests.png)

_Graph 1: requests and failed requests per minute._

![Line graph from 13:40 to 14:10 UTC. Healthy hosts stay at 2 for the whole period.](./img/graph-2-healthy-servers.png)

_Graph 2: healthy servers behind the load balancer._

Both servers passed their health checks during the whole outage, because the health check does not touch the database.

![Line graph from 13:40 to 14:10 UTC. Database connections stay at 2 until 13:53, are at 0 from 13:55 to 14:05, and return to 2 at 14:07.](./img/graph-3-database-connections.png)

_Graph 3: database connections._

The database connections stayed open after the change and dropped to zero when the app replaced them.

This is the baseline: every request failed for 12 minutes, and no alert was sent.

## What I built

The target has three parts, and I built one thing for each.

### The alarm

> “We must find out within five minutes, at any hour, when residents can't submit requests.”

The alarm is built on a synthetic check. Every minute a function sends a test request, the same way the app does. That way a failure is detected even when nobody is using the app. That matters here, because requests are rare: many minutes can pass without one.

An alarm needs an exact condition. Here it is two failed checks in a row. One failure would alert a minute earlier, but a single hiccup would then alert someone for nothing. A missing result also counts as a failure, because a silent check must not look like a healthy system.

The alarm sends an email with links to the dashboard and the runbook.

### The dashboard

> “Whoever gets the alert must see where the problem is, in one place.”

The dashboard is read from top to bottom in the order a request travels: the requests, the servers, the database and the logs.

### The runbook

> “They should get help with finding the cause.”

The runbook is a short guide for the developer who gets the alert. It helps them understand the alert, explains how to read the graphs and says what to do.

To see whether the three work, I ran the incident again.

## Running the incident again

I ran the same test as before. In this test the alarm fired 3 minutes and 5 seconds after the first failed request, and this email arrived within the same minute. That meets the five-minute target.

![The alarm email. It says that the alarm Maintenance request failed entered the ALARM state at 10:27:05 UTC, gives the alarm's description, and has links to the dashboard and the runbook. The repository name in the runbook link is covered.](./img/alarm-email.png)

_The alarm email._

The email links to the dashboard. This is what it looked like during the failure:

![The dashboard at about 10:33 UTC. The alarm is red. Failed requests equal all requests from 10:24. Healthy servers stay at 2. Database connections drop from 2 to 0 at 10:24 while the database's CPU and memory lines continue. The API log lists status 500 lines with db_connect_failed.](./img/dashboard-during-failure.png)

_The dashboard during the failure._

It showed five things:

- Every maintenance request fails.
- Both servers are healthy, with low CPU and memory, so they are running.
- The database's CPU and memory lines continue, so it is running too.
- Database connections are at zero.
- The API log repeats one error: `db_connect_failed`, a timeout.

Together they point to one place: the app can't reach the database. The runbook has a case for this (see case E in the runbook [link to add]), and it leads to the database's security group.

After I put the correct rule back, requests worked again within seconds, and the alarm returned to OK two minutes later. Here is the summary:

|               | Without monitoring | With monitoring                      |
| ------------- | ------------------ | ------------------------------------ |
| Alert         | None               | Email after 3 min 5 s                |
| Where to look | Nothing prepared   | One dashboard, linked from the email |
| What to do    | Nothing prepared   | A runbook with a matching case       |

## Cost

At AWS list prices in the eu-central-1 region, the monitoring costs about $5.80 a month.

![Bar chart of the monthly cost by line. Dashboard $3.00, custom metrics $1.20, metric uploads $0.87, network traffic $0.31, log ingestion $0.19, alarm $0.10, log queries $0.08, synthetic check $0.01 and log storage under $0.01. The dashboard, alarm and synthetic check are fixed. Custom metrics and uploads grow with servers. The others grow with data.](./img/chart-1-monthly-cost.png)

_Chart 1: the monthly cost of the monitoring._

The costs fall into three groups:

- **Fixed: $3.11 a month.** The dashboard, the alarm and the synthetic check. They cost the same whatever the traffic.
- **Grows with servers: $2.07 a month for two servers.** Each server sends its own metrics, such as memory usage, and AWS charges for each of them. So every new server adds another dollar.
- **Grows with data: 60 cents a month.** Logs, log searches and network traffic. They cost more as the amount of data grows, but each can be controlled. For example, logs here are deleted after 30 days. Without that setting, CloudWatch keeps them forever.

Detecting the failure is the cheapest part: the alarm and the synthetic check together cost 11 cents.

As you can see, this monitoring is very cheap compared with the outage it is built to catch. In the story, that outage ended in a damaged apartment.

Now let's see how this cost would grow as the company grows and the load rises. As a starting point, I assumed 200 buildings with 50 apartments each, four maintenance requests per apartment a year and 30 API calls for each request. At a hundred times that size, with four servers instead of two, the same monitoring would cost about $11 a month.

![Stacked bar chart of the estimated monthly cost at three company sizes. 200 buildings: $5.77. 2,000 buildings: $5.99. 20,000 buildings: $10.80. The fixed part stays at $3.11. The part that grows with servers is $2.07, $2.07 and $4.13. The part that grows with data is $0.59, $0.81 and $3.55.](./img/chart-2-cost-by-company-size.png)

_Chart 2: the cost at three company sizes._

Even at this size the monitoring stays cheap: the company is a hundred times bigger, and the cost does not even double.

## Decisions and trade-offs

Every project is a set of trade-offs, and this one is no exception. These are the ones I made for the lab.

- **A Lambda function instead of CloudWatch Synthetics.** The AWS service for synthetic checks has handy features such as browser checks and ready-made reports, but I don't need them here. At one run a minute it would cost more than $50 a month. The function costs about one cent.
- **Test data in the real system.** The check writes a real maintenance request every minute, about 13 times more than the residents submit. In production these test requests need a regular clean-up, and nobody should be notified about them.
- **A partial failure can be missed.** If one server breaks but still passes its health check, only some of the checks fail. The alarm waits for two failures in a row, so it can fire late or never. Counting two failures out of three, or sending several requests in each check, would raise the chance of catching it.
- **Email instead of Slack or a phone call.** Email was enough for the lab. In production the alert should reach a phone.
- **A test with a known cause.** I knew the cause before the test. It shows that the tools work, not how fast a person who does not know the cause would find it.

## Conclusion

In this test, every maintenance request failed while both servers kept passing their health checks. The monitoring detected the outage in just over three minutes and narrowed the search down to the database connection. I built it with AWS-native services, with no new tool or vendor, at an estimated cost of $5.80 a month.
