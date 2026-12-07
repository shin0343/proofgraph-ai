MATCH (release:JiraWorkItem {ari: $jiraAri})-[:content_entity_links_entity]->(policyPage:ConfluencePage {ari: $pageAri})
RETURN DISTINCT policyPage
LIMIT 2
